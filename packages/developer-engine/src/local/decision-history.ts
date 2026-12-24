import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import type { TaskDecision } from '../backend/task-brief.js';

export const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export const hash = /^[a-f0-9]{64}$/;
const commit = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const secret =
  /\p{Cc}|(?:password|passphrase|api[-_ ]?key|authorization|cookie|token|secret|credential)\s*["']?\s*[:=]|\b(?:bearer|basic)\s+\S+|(?:sk-|gh[pousr]_|github_pat_|npm_|AKIA)[a-z0-9_-]{12,}|-----BEGIN .*KEY|:\/\/[^/\s]+@/iu;
const invalid = 'Invalid local decision history. Check the private state directory.';
const limit = 4 * 1024 * 1024;

export async function gitHead(root: string) {
  try {
    const fs = await SrijikaProjectFileSystem.open(root);
    const read = async (name: string) => {
      if ((await fs.inspectRegularFile(name)).nlink !== 1) return '';
      return (await fs.readText(name, 1024)).source.trim();
    };
    const head = await read('.git/HEAD');
    if (commit.test(head)) return head;
    if (!/^ref: refs\/heads\/[\w.-]+(?:\/[\w.-]+)*$/.test(head) || head.includes('..')) return;
    const value = await read('.git/' + head.slice(5));
    if (commit.test(value)) return value;
  } catch {
    // Linked checkouts and packed refs may not expose a local commit.
  }
}

export function categoryOf(value: unknown) {
  if (value === 'decision' || value === 'rejected' || value === 'fix' || value === 'dependency')
    return value;
  throw new Error('Choose decision, rejected, fix or dependency.');
}

const path = (value: unknown) =>
  typeof value === 'string' &&
  !!value &&
  value.length <= 1024 &&
  !/[\\:]/.test(value) &&
  !secret.test(value) &&
  value.split('/').every((p) => p && p !== '.' && p !== '..');

export function decision(value: Omit<TaskDecision, 'id'>): TaskDecision {
  const { selector, revision, note, category, source, test, gitRevision } = value;
  if (
    typeof revision !== 'string' ||
    !hash.test(revision) ||
    typeof selector !== 'string' ||
    !selector.length ||
    selector.length > 1024 ||
    typeof note !== 'string' ||
    !note.trim() ||
    note.length > 500 ||
    secret.test(note) ||
    secret.test(selector)
  )
    throw new Error(
      'Use one decision of at most 500 characters without credentials or control characters.',
    );
  if (
    (source !== undefined &&
      (!source ||
        !path(source.file) ||
        !Number.isSafeInteger(source.line) ||
        source.line < 1 ||
        !Number.isSafeInteger(source.column) ||
        source.column < 1)) ||
    (test !== undefined && !path(test)) ||
    (gitRevision !== undefined && (typeof gitRevision !== 'string' || !commit.test(gitRevision)))
  )
    throw new Error('Invalid decision source, test or Git revision.');
  const fields: Omit<TaskDecision, 'id'> = {
    selector,
    revision,
    note,
    ...(category !== undefined && { category: categoryOf(category) }),
    ...(source && { source: { file: source.file, line: source.line, column: source.column } }),
    ...(test && { test }),
    ...(gitRevision && { gitRevision }),
  };
  const id = sha(
    JSON.stringify(Object.keys(fields).length === 3 ? [selector, revision, note] : fields),
  );
  return { id, ...fields };
}

type Change = {
  type: 'save' | 'supersede' | 'compact' | 'rollback' | 'forget';
  id: string;
  archived: string[];
  at: number;
};
export interface History {
  version: 2;
  records: TaskDecision[];
  events: Change[];
}
export function emptyHistory(): History {
  return { version: 2, records: [], events: [] };
}

export function decodeHistory(source: string) {
  try {
    const packed = source.startsWith('gzip:');
    const text = packed
      ? gunzipSync(Buffer.from(source.slice(5), 'base64'), { maxOutputLength: limit }).toString(
          'utf8',
        )
      : source;
    const data = JSON.parse(text) as History;
    if (
      data.version !== 2 ||
      !Array.isArray(data.records) ||
      data.records.length > 256 ||
      !Array.isArray(data.events) ||
      data.events.length > 1536
    )
      throw new Error(invalid);
    const ids = new Set<string>();
    const records = data.records.map((row) => {
      const result = decision(row);
      if (result.id !== row.id || ids.has(row.id)) throw new Error(invalid);
      ids.add(row.id);
      return result;
    });
    const deleted = new Set<string>();
    const events = data.events.map(({ id, type, archived, at }) => {
      if (
        typeof id !== 'string' ||
        !hash.test(id) ||
        !['save', 'supersede', 'compact', 'rollback', 'forget'].includes(type) ||
        !Number.isSafeInteger(at) ||
        at < 0 ||
        !Array.isArray(archived) ||
        archived.length > 32 ||
        !archived.every((key) => typeof key === 'string' && hash.test(key) && id !== key) ||
        deleted.has(id)
      )
        throw new Error(invalid);
      if (type === 'forget') {
        if (ids.has(id)) throw new Error(invalid);
        deleted.add(id);
      }
      return { id, type, archived, at };
    });
    return { history: { version: 2 as const, records, events }, packed, deleted };
  } catch {
    throw new Error(invalid);
  }
}

export function encodeHistory(history: History, packed: boolean) {
  const body = JSON.stringify(history);
  if (Buffer.byteLength(body) > limit || history.records.length > 256)
    throw new Error('Decision history is full. Forget older records.');
  return packed ? 'gzip:' + gzipSync(body).toString('base64') : body;
}

export function applyEvent(
  history: History,
  type: Change['type'],
  id: string,
  archived: string[] = [],
) {
  if (history.events.length >= (type === 'forget' ? 1536 : 1024))
    throw new Error('Decision history has reached its event limit.');
  history.events.push({ id, type, archived, at: Date.now() });
}
