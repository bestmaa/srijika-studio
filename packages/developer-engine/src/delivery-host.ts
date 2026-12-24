import { SrijikaProjectFileSystem } from './project-filesystem.js';
import { readJournal, recordCheckpoint } from './work-journal.js';
import { digest } from './backend/impact.js';
import { githubOperation, type GitHubHost, type GitHubRequest } from './github-host.js';
import {
  assessDelivery,
  draftDelivery,
  objectOf,
  listOf,
  type DeliveryRequest,
} from './delivery.js';

type Action =
  | { kind: 'monitor'; pull: number }
  | { kind: 'publish' }
  | { kind: 'retry'; pull: number; run: number };
function pathOf(action: Action) {
  if (action.kind !== 'publish' && (!Number.isSafeInteger(action.pull) || action.pull < 1))
    throw new Error('Choose a pull request.');
  if (action.kind === 'retry' && (!Number.isSafeInteger(action.run) || action.run < 1))
    throw new Error('Choose a workflow run.');
  if (!['publish', 'monitor', 'retry'].includes(action.kind)) throw new Error('Unknown operation.');
  return action.kind === 'publish'
    ? 'github.pr.publish'
    : action.kind === 'retry'
      ? 'github.check.retry'
      : 'github.pr.monitor';
}

export async function planDelivery(host: GitHubHost, request: DeliveryRequest, action: Action) {
  const r = structuredClone(request);
  const intent = structuredClone(action);
  const draft = await draftDelivery(host.scope.root, r);
  const fingerprint = digest(JSON.stringify([draft.planId, intent]));
  const operation = githubOperation(
    host,
    r.repository,
    pathOf(intent),
    intent.kind === 'monitor' ? 'read' : 'write',
    undefined,
    fingerprint,
  );
  return { operation, draft, action: intent };
}

export async function runDelivery(
  host: GitHubHost,
  request: DeliveryRequest,
  action: Action,
  approval: string,
) {
  const r = structuredClone(request);
  const { draft, action: intent, operation } = await planDelivery(host, r, action);
  const repo = '/repos/' + draft.repository;
  return host.boundary.execute({ ...operation, approval }, async (credential) => {
    let reads = 0;
    const get = async (path: string) => {
      reads++;
      const response = await host.transport({ method: 'GET', path: repo + path }, credential);
      if (response.status !== 200)
        throw new Error('Repository evidence unavailable. Review access and service status.');
      return response.body;
    };
    const post = async (req: Omit<GitHubRequest, 'method'>) => {
      const response = await host.transport(
        { ...req, path: repo + req.path, method: 'POST' },
        credential,
      );
      if (response.status !== 201)
        throw new Error('Repository action unconfirmed. Check the remote result before retrying.');
      return response.body;
    };
    if (intent.kind === 'publish') {
      const issue = objectOf(await get('/issues/' + r.issue));
      if (
        issue['state'] !== 'open' ||
        issue['number'] !== r.issue ||
        issue['updated_at'] !== r.issueRevision ||
        issue['pull_request']
      )
        throw new Error('Issue changed. Repeat the review.');
      const compare = objectOf(await get('/compare/' + r.baseCommit + '...' + r.head));
      const files = compare['files'];
      if (
        !Array.isArray(files) ||
        files.length !== r.files.length ||
        objectOf(compare['merge_base_commit'])['sha'] !== r.baseCommit ||
        JSON.stringify(files.map((file) => objectOf(file)['filename']).sort()) !==
          JSON.stringify([...r.files].sort())
      )
        throw new Error('The reviewed diff changed.');
      for (const [branch, expected] of [
        [r.base, r.baseCommit],
        [r.branch, r.head],
      ] as const) {
        const ref = objectOf(await get('/git/ref/heads/' + branch));
        if (objectOf(ref['object'])['sha'] !== expected)
          throw new Error('Branch changed. Review a fresh diff.');
      }
      const created = objectOf(
        await post({
          path: '/pulls',
          body: { title: draft.title, body: draft.body, base: r.base, head: r.branch, draft: true },
        }),
      );
      return {
        result:
          objectOf(created['head'])['sha'] === r.head
            ? ('draft-created' as const)
            : ('draft-head-changed' as const),
        reads,
        pull: Number(created['number']),
        head: r.head,
      };
    }
    const pullPath = '/pulls/' + intent.pull;
    const pull = objectOf(await get(pullPath));
    const issue = objectOf(await get('/issues/' + r.issue));
    const report = objectOf(await get('/commits/' + r.head + '/check-runs?per_page=100'));
    const runs = listOf(report['check_runs']);
    if (report['total_count'] !== runs.length)
      throw new Error('Incomplete checks. Inspect all results before proceeding.');
    const reviews = listOf(await get(pullPath + '/reviews?per_page=100'));
    const current = objectOf(await get(pullPath));
    if (
      objectOf(pull['head'])['sha'] !== objectOf(current['head'])['sha'] ||
      current['number'] !== intent.pull
    )
      throw new Error('Pull request changed during review.');
    const assessment = assessDelivery(r, draft, current, issue, runs, reviews);
    if (intent.kind === 'monitor') return { ...assessment, reads };
    if (
      assessment.blockers.some((value) =>
        ['stale-commit', 'issue-changed', 'issue-link', 'closed-without-merge'].includes(value),
      ) ||
      current['merged'] !== false ||
      current['state'] !== 'open'
    )
      throw new Error('Retry unavailable for this revision.');
    const workflow = '/actions/runs/' + intent.run;
    const run = objectOf(await get(workflow));
    const matches = runs.filter(
      (check) =>
        check['head_sha'] === r.head &&
        check['status'] === 'completed' &&
        ['cancelled', 'timed_out', 'startup_failure'].includes(String(check['conclusion'])) &&
        r.requiredChecks.includes(String(check['name'])) &&
        runs.filter((item) => item['name'] === check['name'] && item['head_sha'] === r.head)
          .length === 1 &&
        typeof check['details_url'] === 'string' &&
        check['details_url']
          .toLowerCase()
          .startsWith('https://github.com/' + draft.repository + workflow + '/job/'),
    );
    if (
      !matches.length ||
      runs.some(
        (check) =>
          check['head_sha'] === r.head &&
          check['conclusion'] === 'failure' &&
          typeof check['details_url'] === 'string' &&
          check['details_url']
            .toLowerCase()
            .startsWith('https://github.com/' + draft.repository + workflow + '/job/'),
      ) ||
      run['head_sha'] !== r.head ||
      run['id'] !== intent.run ||
      run['run_attempt'] !== 1 ||
      run['status'] !== 'completed' ||
      !['cancelled', 'timed_out', 'startup_failure'].includes(String(run['conclusion']))
    )
      throw new Error('Only a first interrupted required run is eligible for an approved retry.');
    const fresh = objectOf(await get(pullPath));
    if (
      fresh['number'] !== intent.pull ||
      fresh['state'] !== 'open' ||
      fresh['merged'] !== false ||
      objectOf(fresh['head'])['sha'] !== r.head ||
      objectOf(fresh['base'])['sha'] !== r.baseCommit
    )
      throw new Error('Pull request changed before retry.');
    // A second approved request may still see the first attempt after a lost response.
    const key = digest(JSON.stringify(['workflow-retry', draft.repository, r.head, intent.run, 1]));
    const fs = await SrijikaProjectFileSystem.open(host.scope.root);
    const journal = await readJournal(fs, 'github');
    if (journal.changes.includes(key))
      throw new Error('Retry already attempted. Review the workflow.');
    await recordCheckpoint(fs, journal, [key], 'github');
    await post({ path: workflow + '/rerun-failed-jobs' });
    return { result: 'retry-requested' as const, head: r.head, reads, retries: 1 };
  });
}
