import { disclosurePolicy, type DisclosurePolicy } from './disclosure.js';
import {
  githubFingerprint,
  githubOperation,
  githubRepository,
  requestGitHub,
  type GitHubHost,
  type GitHubRepository,
} from './github-host.js';
import {
  issueNumber,
  issueRepository,
  issueSummary,
  rankIssueDuplicates,
  readIssue,
  record,
  reviewedText,
  type GitHubIssue,
  type IssueSummary,
} from './github-issue-model.js';
import { createGoals, goalSnapshot, linkGoalIssue } from './project-goals.js';
import { SrijikaProjectFileSystem } from './project-filesystem.js';
import { readJournal, recordCheckpoint } from './work-journal.js';
import type { WorkOperation } from './work-permissions.js';

export type { GitHubIssue, GitHubIssueReference } from './github-issue-model.js';

export type GitHubIssueQuery =
  | { kind: 'intake'; numbers: readonly number[] }
  | { kind: 'duplicates'; title: string; pages?: number }
  | { kind: 'create'; title: string; body: string; pages?: number }
  | { kind: 'update'; number: number; title: string; body: string };

const pageSize = 50;

function issueQuery(query: GitHubIssueQuery) {
  if (query.kind === 'intake') {
    const numbers = [...new Set(query.numbers)].sort((a, b) => a - b);
    if (!numbers.length || numbers.length > 12 || !numbers.every(issueNumber))
      throw new Error('Select one to twelve issue numbers.');
    return { kind: query.kind, numbers };
  }
  if (typeof query.title !== 'string' || query.title.length > 256 || !query.title.trim())
    throw new Error('Enter the title to review.');
  if (query.kind === 'update') {
    if (!issueNumber(query.number) || typeof query.body !== 'string' || query.body.length > 16_000)
      throw new Error('Select the issue number and review its edited description.');
    return { kind: query.kind, number: query.number, title: query.title, body: query.body };
  }
  if (query.kind !== 'duplicates' && query.kind !== 'create')
    throw new Error('Choose an issue intake or review action.');
  const pages = query.pages ?? 5;
  if (!Number.isSafeInteger(pages) || pages < 1 || pages > 20)
    throw new Error('Review between one and twenty issue pages.');
  if (query.kind === 'duplicates') return { kind: query.kind, title: query.title, pages };
  if (typeof query.body !== 'string' || query.body.length > 16_000)
    throw new Error('Review a description of at most 16,000 characters.');
  return { kind: query.kind, title: query.title, body: query.body, pages };
}

export function githubIssueReadOperation(
  host: GitHubHost,
  repository: GitHubRepository,
  query: GitHubIssueQuery,
  approval?: string,
) {
  const selected = issueQuery(query);
  return githubOperation(
    host,
    repository,
    'github.issues.' + selected.kind + '.read',
    'read',
    approval,
    githubFingerprint([1, selected]),
  );
}

// Preserve sanitized errors through the permission boundary. Never pass transport response errors through.
async function checked<T>(
  host: GitHubHost,
  operation: WorkOperation,
  work: (credential?: string) => Promise<T>,
) {
  let failure: unknown;
  try {
    return await host.boundary.execute(operation, async (credential) => {
      try {
        return await work(credential);
      } catch (error) {
        failure = error;
        throw error;
      }
    });
  } catch (error) {
    throw failure ?? error;
  }
}

function readProject<T>(host: GitHubHost, work: (policy: DisclosurePolicy) => Promise<T>) {
  return checked(
    host,
    { scope: host.scope, capability: 'read', action: 'github.issues.project', paths: ['.'] },
    async () => work(await disclosurePolicy(host.scope.root)),
  );
}

function issuePath(key: string, number?: number) {
  return '/repos/' + key + '/issues' + (number === undefined ? '' : '/' + number);
}

async function fetchIssue(
  host: GitHubHost,
  key: string,
  number: number,
  policy: DisclosurePolicy,
  credential?: string,
) {
  const raw = await requestGitHub(
    host,
    { method: 'GET', path: issuePath(key, number) },
    credential,
  );
  const issue = readIssue(raw, key, policy);
  if (issue.reference.number !== number)
    throw new Error('Issue number changed. Review its selected reference.');
  return { issue, raw: record(raw) };
}

async function duplicates(
  host: GitHubHost,
  key: string,
  title: string,
  pages: number,
  policy: DisclosurePolicy,
  credential?: string,
) {
  const issues = new Map<number, IssueSummary>();
  let complete = false,
    pagesRead = 0;
  for (let page = 1; page <= pages; page++) {
    const path =
      issuePath(key) +
      '?state=all&sort=created&direction=asc&per_page=' +
      pageSize +
      '&page=' +
      page;
    const rows = await requestGitHub(host, { method: 'GET', path }, credential);
    if (!Array.isArray(rows) || rows.length > pageSize)
      throw new Error('GitHub returned an invalid issue page.');
    pagesRead++;
    for (const row of rows) {
      if (record(row)['pull_request']) continue;
      const issue = issueSummary(row, key, policy);
      issues.set(issue.id, issue);
    }
    if (rows.length < pageSize) {
      complete = true;
      break;
    }
  }
  return {
    complete,
    pagesRead,
    issuesScanned: issues.size,
    withheld: [...issues.values()].filter((issue) => issue.title === null).length,
    candidates: rankIssueDuplicates(title, [...issues.values()]),
  };
}

type Duplicates = Awaited<ReturnType<typeof duplicates>>;

function scopeMarker(host: GitHubHost, policy: DisclosurePolicy) {
  const { task, revision } = host.scope;
  return { task, revision, policy: policy.revision };
}

export async function intakeGitHubIssues(
  host: GitHubHost,
  repository: GitHubRepository,
  numbers: readonly number[],
  approval: string,
) {
  const key = githubRepository(repository);
  const query = { kind: 'intake', numbers } as const;
  const selected = issueQuery(query);
  if (selected.kind !== 'intake') throw new Error('Select issue numbers.');
  return readProject(host, async (policy) => {
    if (!policy.allowsText(key))
      throw new Error('GitHub repository is unavailable in this project.');
    const fetched = await checked(
      host,
      githubIssueReadOperation(host, repository, query, approval),
      async (credential) => {
        const issues: GitHubIssue[] = [];
        for (const number of selected.numbers)
          issues.push((await fetchIssue(host, key, number, policy, credential)).issue);
        return issues;
      },
    );
    const local = await goalSnapshot(host.scope.root, { boundary: host.boundary });
    if (local.revision !== host.scope.revision)
      throw new Error('Project changed. Refresh issue intake.');
    const links = new Map(
      local.goals.filter((g) => g.issue?.repository === key).map((g) => [g.issue!.id, g.id]),
    );
    return {
      version: 1 as const,
      untrusted: true as const,
      repository: key,
      issues: fetched.map((issue) => ({ ...issue, linkedGoal: links.get(issue.id) ?? null })),
    };
  });
}

export async function reviewGitHubDuplicates(
  host: GitHubHost,
  repository: GitHubRepository,
  title: string,
  approval: string,
  pages?: number,
) {
  const key = githubRepository(repository);
  const query = { kind: 'duplicates', title, pages: pages ?? 5 } as const;
  return readProject(host, (policy) => {
    if (!policy.allowsText(key))
      throw new Error('GitHub repository is unavailable in this project.');
    reviewedText(title, 256, policy);
    return checked(
      host,
      githubIssueReadOperation(host, repository, query, approval),
      (credential) => duplicates(host, key, title, pages ?? 5, policy, credential),
    );
  });
}

type LocalPlan = {
  repository: string;
  issueId: number;
  number: number;
  goal: string;
  title: string;
  acceptance: string[];
  existing: boolean;
  context: ReturnType<typeof scopeMarker>;
};

function goalOperation(host: GitHubHost, plan: LocalPlan, approval?: string): WorkOperation {
  return {
    scope: { ...host.scope, task: plan.goal },
    capability: 'write',
    paths: ['.'],
    destructive: true,
    action: 'github.issues.goal:' + githubFingerprint(plan),
    ...(approval && { approval }),
  };
}

export async function previewGitHubGoal(
  host: GitHubHost,
  issue: GitHubIssue,
  options: { goal?: string; acceptance?: readonly string[] } = {},
) {
  return readProject(host, async (policy) => {
    const repository = githubRepository(issueRepository(issue.reference.repository));
    if (
      !policy.allowsText(repository) ||
      !issueNumber(issue.id) ||
      !issueNumber(issue.reference.number)
    )
      throw new Error('Select an available issue.');
    const state = await goalSnapshot(host.scope.root, { boundary: host.boundary });
    if (state.revision !== host.scope.revision)
      throw new Error('Project changed. Refresh issue intake.');
    const linked = state.goals.find(
      (g) => g.issue?.repository === repository && g.issue.id === issue.id,
    );
    const goal =
      options.goal ?? linked?.id ?? 'gh-' + githubFingerprint([repository, issue.id]).slice(0, 48);
    if (!/^[a-z][a-z0-9_-]{0,63}$/u.test(goal) || (linked && linked.id !== goal))
      throw new Error('Issue is already linked or the selected goal is invalid.');
    const existing = state.goals.find((g) => g.id === goal);
    if ((options.goal && !existing) || (existing?.issue && !linked))
      throw new Error('Select an accessible unlinked goal.');
    const title = reviewedText(existing?.title ?? issue.title, 256, policy);
    const acceptance = [...new Set(existing?.criteria ?? options.acceptance ?? issue.acceptance)];
    if (!acceptance.length || acceptance.length > 16)
      throw new Error('Review one to sixteen acceptance criteria before importing.');
    acceptance.forEach((item) => reviewedText(item, 256, policy));
    const plan: LocalPlan = {
      repository,
      issueId: issue.id,
      number: issue.reference.number,
      goal,
      title,
      acceptance,
      existing: !!existing,
      context: scopeMarker(host, policy),
    };
    return {
      version: 1 as const,
      untrusted: true as const,
      plan,
      operation: goalOperation(host, plan),
    };
  });
}

export async function applyGitHubGoal(host: GitHubHost, plan: LocalPlan, approval: string) {
  return readProject(host, async (policy) => {
    if (
      githubFingerprint(plan.context) !== githubFingerprint(scopeMarker(host, policy)) ||
      githubRepository(issueRepository(plan.repository)) !== plan.repository ||
      !policy.allowsText(plan.repository) ||
      !issueNumber(plan.issueId) ||
      !issueNumber(plan.number)
    )
      throw new Error('Issue import changed. Review the current goal draft.');
    const source = { repository: plan.repository, id: plan.issueId };
    const hostConditions = { boundary: host.boundary };
    return checked(host, goalOperation(host, plan, approval), async () => {
      const state = await goalSnapshot(host.scope.root, hostConditions);
      if (state.revision !== host.scope.revision)
        throw new Error('Project changed. Review the current issue.');
      const linked = state.goals.find(
        (g) => g.issue?.repository === source.repository && g.issue.id === source.id,
      );
      if (linked) {
        if (linked.id !== plan.goal)
          throw new Error('Issue is already linked to a different goal.');
        return linked;
      }
      if (plan.existing) {
        const target = state.goals.find((g) => g.id === plan.goal);
        if (
          target?.title !== plan.title ||
          JSON.stringify(target.criteria) !== JSON.stringify(plan.acceptance)
        )
          throw new Error('Goal changed. Review the current issue.');
        return linkGoalIssue(
          host.scope.root,
          plan.goal,
          source,
          host.scope.revision,
          hostConditions,
        );
      }
      const [goal] = await createGoals(
        host.scope.root,
        [
          {
            id: plan.goal,
            title: plan.title,
            criteria: plan.acceptance,
            issue: source,
          },
        ],
        hostConditions,
      );
      return goal!;
    });
  });
}

type PublishPlan = {
  repository: string;
  context: ReturnType<typeof scopeMarker>;
  title: string;
  body: string;
} & (
  | { kind: 'create'; pages: number; duplicateReview: Duplicates }
  | { kind: 'update'; number: number; issueId: number; previous: string }
);

export function githubIssueWriteOperation(host: GitHubHost, plan: PublishPlan, approval?: string) {
  return githubOperation(
    host,
    issueRepository(plan.repository),
    'github.issues.' + plan.kind,
    'write',
    approval,
    githubFingerprint([1, plan]),
  );
}

export async function previewGitHubIssueChange(
  host: GitHubHost,
  repository: GitHubRepository,
  query: Extract<GitHubIssueQuery, { kind: 'create' | 'update' }>,
  approval: string,
) {
  const key = githubRepository(repository);
  const selected = issueQuery(query);
  if (selected.kind !== 'create' && selected.kind !== 'update')
    throw new Error('Review an issue edit.');
  return readProject(host, (policy) => {
    if (!policy.allowsText(key))
      throw new Error('GitHub repository is unavailable in this project.');
    const title = reviewedText(selected.title, 256, policy);
    const body = reviewedText(selected.body, 16_000, policy, true);
    const base = { repository: key, title, body, context: scopeMarker(host, policy) };
    return checked(
      host,
      githubIssueReadOperation(host, repository, selected, approval),
      async (credential) => {
        if (selected.kind === 'create') {
          const duplicateReview = await duplicates(
            host,
            key,
            title,
            selected.pages,
            policy,
            credential,
          );
          const blocker = !duplicateReview.complete
            ? 'incomplete-review'
            : duplicateReview.withheld
              ? 'withheld-candidates'
              : duplicateReview.candidates.some((candidate) => candidate.exact)
                ? 'exact-duplicate'
                : null;
          const plan: PublishPlan = {
            ...base,
            kind: 'create',
            pages: selected.pages,
            duplicateReview,
          };
          return {
            version: 1 as const,
            dryRun: true as const,
            blocker,
            plan,
            operation: blocker ? null : githubIssueWriteOperation(host, plan),
          };
        }
        const { issue, raw } = await fetchIssue(host, key, selected.number, policy, credential);
        const blocker =
          issue.withheld || issue.truncated
            ? 'withheld-issue'
            : title === raw['title'] && body === (raw['body'] ?? '')
              ? 'unchanged'
              : null;
        const plan: PublishPlan = {
          ...base,
          kind: 'update',
          number: selected.number,
          issueId: issue.id,
          previous: githubFingerprint([issue.id, raw['title'], raw['body'] ?? '']),
        };
        return {
          version: 1 as const,
          dryRun: true as const,
          blocker,
          plan,
          operation: blocker ? null : githubIssueWriteOperation(host, plan),
        };
      },
    );
  });
}

async function reservePublication(root: string, key: string) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const journal = await readJournal(fs, 'github');
  if (journal.changes.includes(key))
    throw new Error(
      'This issue publication was already attempted. Inspect the issue on GitHub before recovery.',
    );
  await recordCheckpoint(fs, journal, [key], 'github');
}

export async function applyGitHubIssueChange(
  host: GitHubHost,
  plan: PublishPlan,
  approval: string,
) {
  return readProject(host, async (policy) => {
    const repository = githubRepository(issueRepository(plan.repository));
    if (
      repository !== plan.repository ||
      !policy.allowsText(repository) ||
      githubFingerprint(plan.context) !== githubFingerprint(scopeMarker(host, policy))
    )
      throw new Error('Project or policy changed. Review a fresh issue draft.');
    const title = reviewedText(plan.title, 256, policy);
    const body = reviewedText(plan.body, 16_000, policy, true);
    if (
      plan.kind === 'create' &&
      (!plan.duplicateReview.complete ||
        plan.duplicateReview.withheld ||
        plan.duplicateReview.candidates.some((candidate) => candidate.exact))
    )
      throw new Error('Resolve the incomplete or duplicate issue review before publishing.');
    if (plan.kind !== 'create' && (plan.kind !== 'update' || !issueNumber(plan.number)))
      throw new Error('Review the issue publication before applying it.');
    return checked(host, githubIssueWriteOperation(host, plan, approval), async (credential) => {
      if (plan.kind === 'create') {
        if (!Number.isSafeInteger(plan.pages) || plan.pages < 1 || plan.pages > 20)
          throw new Error('Review the issue publication before applying it.');
        const current = await duplicates(host, repository, title, plan.pages, policy, credential);
        if (githubFingerprint(current) !== githubFingerprint(plan.duplicateReview))
          throw new Error('Remote duplicate review changed. Review a fresh issue draft.');
      } else {
        const { issue, raw } = await fetchIssue(host, repository, plan.number, policy, credential);
        if (
          issue.withheld ||
          issue.truncated ||
          issue.id !== plan.issueId ||
          githubFingerprint([issue.id, raw['title'], raw['body'] ?? '']) !== plan.previous
        )
          throw new Error('Remote issue changed. Review a fresh issue draft.');
        if (title === raw['title'] && body === (raw['body'] ?? ''))
          throw new Error('Issue is unchanged.');
      }
      const previous = plan.kind === 'update' ? [plan.number, plan.previous] : [];
      await reservePublication(
        host.scope.root,
        githubFingerprint([repository, ...previous, title, body]),
      );
      const number = plan.kind === 'update' ? plan.number : undefined;
      const result = await requestGitHub(
        host,
        {
          method: plan.kind === 'create' ? 'POST' : 'PATCH',
          path: issuePath(repository, number),
          body: { title, body },
        },
        credential,
      );
      const issue = issueSummary(result, repository, policy);
      if (
        plan.kind === 'update' &&
        (issue.id !== plan.issueId || issue.reference.number !== plan.number)
      )
        throw new Error(
          'GitHub could not confirm the selected issue. Inspect the remote before recovery.',
        );
      return { version: 1 as const, reference: issue.reference, id: issue.id, state: issue.state };
    });
  });
}
