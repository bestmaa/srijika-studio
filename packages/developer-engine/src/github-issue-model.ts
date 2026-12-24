import type { DisclosurePolicy } from './disclosure.js';
import { githubRepository, type GitHubRepository } from './github-host.js';

export interface GitHubIssueReference {
  repository: string;
  number: number;
}

export interface GitHubIssue {
  reference: GitHubIssueReference;
  id: number;
  state: 'open' | 'closed';
  title: string | null;
  body: string;
  milestone: { number: number; title: string | null } | null;
  acceptance: string[];
  references: GitHubIssueReference[];
  withheld: number;
  truncated: boolean;
}

export type IssueSummary = Pick<GitHubIssue, 'reference' | 'id' | 'state' | 'title'>;

const blocks = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u;
const mentions =
  /(?:^|[\s([])(?:([a-z\d-]+)\/([a-z\d_.-]+))?#([1-9]\d*)\b|https:\/\/github\.com\/([a-z\d-]+)\/([a-z\d_.-]+)\/issues\/([1-9]\d*)\b/giu;

export const issueNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

export function record(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('GitHub returned an invalid issue response.');
  return value as Record<string, unknown>;
}

export function issueRepository(repositoryKey: string): GitHubRepository {
  const [owner, name, extra] = repositoryKey.split('/');
  if (!owner || !name || extra) throw new Error('Choose one GitHub owner and repository.');
  return { owner, name };
}

export function issueSummary(value: unknown, key: string, policy: DisclosurePolicy): IssueSummary {
  const issue = record(value);
  const { id, number, state, title } = issue;
  if (
    !issueNumber(id) ||
    !issueNumber(number) ||
    (state !== 'open' && state !== 'closed') ||
    typeof title !== 'string' ||
    title.length > 256 ||
    !title.trim() ||
    issue['pull_request'] ||
    (issue['repository_url'] !== undefined &&
      (typeof issue['repository_url'] !== 'string' ||
        issue['repository_url'].toLowerCase() !== 'https://api.github.com/repos/' + key))
  )
    throw new Error('GitHub returned an invalid issue response.');
  return {
    id,
    state,
    reference: { repository: key, number },
    title: policy.allowsText(title) ? title : null,
  };
}

export function readIssue(value: unknown, key: string, policy: DisclosurePolicy): GitHubIssue {
  const issue = record(value);
  const summary = issueSummary(issue, key, policy);
  let milestone: GitHubIssue['milestone'] = null;
  let withheld = summary.title === null ? 1 : 0;
  if (issue['milestone'] != null) {
    const { title, number } = record(issue['milestone']);
    if (typeof title !== 'string' || title.length > 256 || !issueNumber(number))
      throw new Error('GitHub returned an invalid issue milestone.');
    const visible = policy.allowsText(title);
    if (!visible) withheld++;
    milestone = { number, title: visible ? title : null };
  }
  const source = issue['body'];
  if (source != null && typeof source !== 'string')
    throw new Error('GitHub returned an invalid issue description.');
  const normalized = (source ?? '').replace(/\r\n?/gu, '\n');
  const bounded = normalized.slice(0, 16_000);
  const lines = (
    normalized.length > bounded.length ? bounded.replace(/\n?[^\n]*$/u, '') : bounded
  ).split('\n');
  const disclosed = lines.map((line) => {
    const text = line.replaceAll('\t', ' ');
    if (policy.allowsText(text)) return text;
    withheld++;
    return '[withheld]';
  });
  const acceptance = new Set<string>(),
    refs = new Map<string, GitHubIssueReference>();
  let fence: string | undefined;
  let truncated = bounded.length !== normalized.length;
  for (const line of disclosed) {
    const marker = /^\s*(\x60{3,}|~{3,})(.*)$/u.exec(line);
    if (marker?.[1]) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence) && !marker[2]?.trim()) fence = undefined;
      continue;
    }
    if (fence) continue;
    const check = /^\s*[-*]\s+\[[ xX]\]\s+(.+)$/u.exec(line)?.[1]?.trim();
    if (check) {
      if (check.length <= 256 && acceptance.size < 16) acceptance.add(check);
      else truncated = true;
    }
    for (const [, owner, name, shortNumber, urlOwner, urlName, urlNumber] of line.matchAll(
      mentions,
    )) {
      const number = Number(shortNumber ?? urlNumber);
      if (!issueNumber(number)) continue;
      const refOwner = owner ?? urlOwner,
        refName = name ?? urlName;
      let repository = key;
      if (refOwner && refName) {
        try {
          repository = githubRepository({ owner: refOwner, name: refName });
        } catch {
          continue;
        }
      }
      if (!policy.allowsText(repository)) continue;
      const ref = repository + '#' + number;
      if (refs.size < 32) refs.set(ref, { repository, number });
      else if (!refs.has(ref)) truncated = true;
    }
  }
  return {
    ...summary,
    body: disclosed.join('\n'),
    milestone,
    acceptance: [...acceptance],
    references: [...refs.values()],
    withheld,
    truncated,
  };
}

export function reviewedText(
  value: unknown,
  max: number,
  policy: DisclosurePolicy,
  multiline = false,
) {
  if (
    typeof value !== 'string' ||
    value.length > max ||
    (!multiline && !value.trim()) ||
    (!multiline && blocks.test(value)) ||
    !value.split('\n').every(policy.allowsText)
  )
    throw new Error('Review and edit the issue text before continuing.');
  return value;
}

const common = new Set(['a', 'an', 'and', 'for', 'in', 'of', 'on', 'the', 'to', 'with']);
function words(text: string) {
  return new Set(
    (
      text
        .normalize('NFKC')
        .toLowerCase()
        .match(/[\p{L}\p{N}]+/gu) ?? []
    ).filter((word) => !common.has(word)),
  );
}

export function rankIssueDuplicates(title: string, issues: readonly IssueSummary[]) {
  const target = words(title);
  return issues
    .flatMap((issue) => {
      if (!issue.title) return [];
      const tokens = words(issue.title);
      const overlap = [...tokens].filter((word) => target.has(word)).length;
      const exact = title.trim().toLowerCase() === issue.title.trim().toLowerCase();
      const score = exact ? 1 : overlap / Math.max(1, tokens.size + target.size - overlap);
      return exact || (overlap >= 2 && score >= 0.5)
        ? [{ ...issue, score: Math.round(score * 100) / 100, exact }]
        : [];
    })
    .sort((a, b) => b.score - a.score || a.reference.number - b.reference.number)
    .slice(0, 12);
}
