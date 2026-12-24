import { digest } from './backend/impact.js';
import { disclosurePolicy } from './disclosure.js';
import { githubRepository, type GitHubRepository } from './github-host.js';

export interface AcceptanceProof {
  criterion: string;
  kind: 'test' | 'manual';
  head: string;
  passed: boolean;
  evidence: string;
}
export interface DeliveryRequest {
  repository: GitHubRepository;
  issue: number;
  issueRevision: string;
  title: string;
  base: string;
  baseCommit: string;
  branch: string;
  head: string;
  files: readonly string[];
  criteria: readonly string[];
  proof: readonly AcceptanceProof[];
  requiredChecks: readonly string[];
  minimumReviews: number;
}
const branch = /^[a-zA-Z0-9_][\w./-]{0,119}$/u;
const commit = /^[a-f0-9]{40}$/u;
const positive = (value: number) => Number.isSafeInteger(value) && value > 0;
function validateRef(ref: string) {
  return (
    branch.test(ref) &&
    !ref.includes('..') &&
    ref
      .split('/')
      .every(
        (part) => part && !part.startsWith('.') && !part.endsWith('.lock') && !part.endsWith('.'),
      )
  );
}
function unique(items: readonly string[], max: number) {
  return items.length > 0 && items.length <= max && new Set(items).size === items.length;
}

export async function draftDelivery(root: string, request: DeliveryRequest) {
  const r = structuredClone(request);
  const repository = githubRepository(r.repository);
  const policy = await disclosurePolicy(root);
  const label = (item: string) =>
    typeof item === 'string' &&
    !!item.trim() &&
    item.length <= 240 &&
    policy.allowsText(item) &&
    !/[\r\n@<>#`[\]]|:\/\//u.test(item);
  if (
    !positive(r.issue) ||
    !validateRef(r.base) ||
    !validateRef(r.branch) ||
    r.base === r.branch ||
    !commit.test(r.baseCommit) ||
    !commit.test(r.head) ||
    r.head === r.baseCommit ||
    !label(r.title) ||
    !Number.isFinite(Date.parse(r.issueRevision)) ||
    !positive(r.minimumReviews) ||
    r.minimumReviews > 10 ||
    !unique(r.files, 299) ||
    !r.files.every((name) => policy.allowsPath(name) && name.length <= 512) ||
    !unique(r.criteria, 32) ||
    !r.criteria.every(label) ||
    !unique(r.requiredChecks, 50) ||
    !r.requiredChecks.every(
      (name) => policy.allowsText(name) && !!name.trim() && name.length <= 200,
    ) ||
    r.proof.length > r.criteria.length ||
    new Set(r.proof.map((p) => p.criterion)).size !== r.proof.length ||
    !r.proof.every(
      (p) =>
        r.criteria.includes(p.criterion) &&
        ['test', 'manual'].includes(p.kind) &&
        typeof p.passed === 'boolean' &&
        commit.test(p.head) &&
        label(p.evidence),
    )
  )
    throw new Error(
      'Review the branch, exact commits, required checks, acceptance criteria and shareable evidence.',
    );
  const rows = r.criteria.map((criterion) => {
    const evidence = r.proof.find((item) => item.criterion === criterion);
    const status = !evidence
      ? 'missing'
      : evidence.head !== r.head
        ? 'stale'
        : evidence.passed
          ? 'verified'
          : 'failed';
    return { criterion, status, kind: evidence?.kind, evidence: evidence?.evidence };
  });
  const missing = rows.filter((row) => row.status !== 'verified').map((row) => row.criterion);
  const body = [
    'Refs #' + r.issue,
    '',
    'Reviewed ' +
      r.files.length +
      ' changed paths from ' +
      r.baseCommit +
      ' through ' +
      r.head +
      '.',
    '',
    '## Acceptance evidence',
    '',
    ...rows.map(
      (row) =>
        '- [' +
        (row.status === 'verified' ? 'x' : ' ') +
        '] ' +
        row.criterion +
        ' (' +
        row.status +
        ')' +
        (row.kind ? ' ' + row.kind + ' · ' + row.evidence : ''),
    ),
  ].join('\n');
  const planId = digest(
    JSON.stringify([
      repository,
      r.issue,
      r.issueRevision,
      r.title,
      r.base,
      r.baseCommit,
      r.branch,
      r.head,
      [...r.files].sort(),
      r.requiredChecks,
      r.minimumReviews,
      body,
      policy.revision,
    ]),
  );
  return {
    version: 1 as const,
    repository,
    planId,
    head: r.head,
    body,
    title: r.title,
    missing,
    rows,
  };
}

export type DeliveryRecord = Record<string, unknown>;
export function objectOf(value: unknown): DeliveryRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Incomplete repository response.');
  return value as DeliveryRecord;
}
export function listOf(value: unknown) {
  if (!Array.isArray(value) || value.length >= 100)
    throw new Error('Incomplete or unbounded repository response.');
  return value.map(objectOf);
}

type CheckStatus = 'passed' | 'failed' | 'pending' | 'cancelled' | 'unavailable';
function conclusion(row: DeliveryRecord): CheckStatus {
  if (row['status'] !== 'completed') return 'pending';
  switch (row['conclusion']) {
    case 'success':
      return 'passed';
    case 'failure':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    case 'queued':
    case 'in_progress':
      return 'pending';
    default:
      return 'unavailable';
  }
}

export function assessDelivery(
  r: DeliveryRequest,
  draft: Awaited<ReturnType<typeof draftDelivery>>,
  pr: DeliveryRecord,
  issue: DeliveryRecord,
  runs: DeliveryRecord[],
  reviews: DeliveryRecord[],
) {
  const blockers: string[] = [];
  const head = objectOf(pr['head']);
  const base = objectOf(pr['base']);
  const author = objectOf(pr['user'])['login'];
  if (
    head['sha'] !== r.head ||
    head['ref'] !== r.branch ||
    base['ref'] !== r.base ||
    base['sha'] !== r.baseCommit ||
    String(objectOf(head['repo'])['full_name']).toLowerCase() !== draft.repository
  )
    blockers.push('stale-commit');
  if (
    issue['state'] !== 'open' ||
    issue['updated_at'] !== r.issueRevision ||
    issue['number'] !== r.issue ||
    issue['pull_request']
  )
    blockers.push('issue-changed');
  if (typeof pr['body'] !== 'string' || !pr['body'].split(/\r?\n/u).includes('Refs #' + r.issue))
    blockers.push('issue-link');
  if (pr['draft'] !== false) blockers.push('draft');
  if (pr['state'] !== 'open' && pr['merged'] !== true) blockers.push('closed-without-merge');
  if (pr['merged'] !== true && pr['mergeable_state'] !== 'clean') blockers.push('repository-rules');
  const latest = new Map<string, unknown>();
  for (const review of reviews) {
    const name = objectOf(review['user'])['login'];
    if (
      typeof author !== 'string' ||
      typeof name !== 'string' ||
      !name ||
      name.toLowerCase() === author.toLowerCase()
    )
      continue;
    const state = review['state'];
    if (!['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(String(state))) continue;
    latest.set(name.toLowerCase(), review['commit_id'] === r.head ? state : 'outdated');
  }
  const approvals = [...latest.values()].filter((v) => v === 'APPROVED').length;
  if (approvals < r.minimumReviews || [...latest.values()].includes('CHANGES_REQUESTED'))
    blockers.push('review-required');
  const checks = r.requiredChecks.map((name) => {
    const matches = runs.filter((item) => item['head_sha'] === r.head && item['name'] === name);
    const status: CheckStatus = matches.length === 1 ? conclusion(matches[0]!) : 'unavailable';
    return { name, status };
  });
  if (checks.some((c) => c.status !== 'passed')) blockers.push('required-checks');
  if (draft.missing.length) blockers.push('acceptance-evidence');
  if (pr['merged'] !== true) blockers.push('not-merged');
  return {
    version: 1,
    head: r.head,
    planId: draft.planId,
    checks,
    approvals,
    blockers,
    missing: draft.missing,
    result: blockers.length ? ('blocked' as const) : ('ready-for-manual-review' as const),
  };
}
