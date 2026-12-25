import { privateCacheFile } from './impact-cache-storage.js';
import { digest } from './impact.js';

export interface ContextDelta {
  status: 'fresh' | 'changed' | 'unchanged';
  receipt: string | null;
  added?: number[];
  edited?: number[];
  removed?: number[];
  order?: (number | null)[];
}

// A receipt identifies one result page. Persist no selectors, paths or excerpts.
interface Snapshot {
  request: string;
  revision: string;
  metadata: string;
  rows: [id: string, value: string][];
}
const hash = (value: unknown) => digest(JSON.stringify(value));
const isHash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const receiptOf = (snapshot: Snapshot) => hash(snapshot);

function validSnapshot(value: unknown): value is Snapshot {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 4) return false;
  const { request, revision, metadata, rows } = value as Partial<Snapshot>;
  return (
    [request, revision, metadata].every(isHash) &&
    Array.isArray(rows) &&
    rows.length <= 100 &&
    rows.every((row) => Array.isArray(row) && row.length === 2 && row.every(isHash))
  );
}

function snapshots(raw: string): Snapshot[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length > 32) return [];
    return parsed.filter(validSnapshot);
  } catch {
    return [];
  }
}

function difference(previous: Snapshot, current: Snapshot, receipt: string): ContextDelta {
  const before = new Map(previous.rows.map(([id], i) => [id, i]));
  const added: number[] = [],
    edited: number[] = [];
  const order = current.rows.map(([id, value], index) => {
    const old = before.get(id);
    if (old === undefined) added.push(index);
    else {
      before.delete(id);
      if (previous.rows[old]![1] === value) return old;
      edited.push(index);
    }
    return null;
  });
  const removed = [...before.values()];
  if (
    !removed.length &&
    order.every((old, i) => old === i) &&
    current.metadata === previous.metadata
  )
    return { status: 'unchanged', receipt };
  return { status: 'changed', receipt, added, edited, removed, order };
}

export async function receiptStatus(
  root: string,
  prior: string,
  request: unknown,
  revision: string,
) {
  if (!isHash(prior)) throw new Error('Use --delta new or a previous receipt.');
  const project = digest(root);
  const key = hash([project, request]);
  try {
    const file = await privateCacheFile('delta-' + project, false);
    const previous =
      file &&
      snapshots(file.original).find((page) => page.request === key && receiptOf(page) === prior);
    if (previous) return previous.revision === revision ? ('current' as const) : ('stale' as const);
  } catch {
    // Report an unavailable base without exposing private storage details.
  }
  return 'unverifiable' as const;
}

export async function compareContext(
  root: string,
  prior: string,
  request: unknown,
  revision: string,
  metadata: unknown,
  rows: { id: string; value: unknown }[],
): Promise<ContextDelta> {
  if (prior !== 'new' && !isHash(prior)) throw new Error('Use --delta new or a previous receipt.');
  const project = digest(root);
  const current: Snapshot = {
    request: hash([project, request]),
    revision,
    metadata: hash(metadata),
    rows: rows.map(({ id, value }) => [digest(id), hash(value)]),
  };
  const receipt = receiptOf(current);
  try {
    const file = await privateCacheFile('delta-' + project, false);
    if (file) {
      const pages = snapshots(file.original);
      const previous = pages.find(
        (page) => page.request === current.request && receiptOf(page) === prior,
      );
      const next = pages.filter((page) => receiptOf(page) !== receipt).slice(-31);
      if ((await file.save(JSON.stringify([...next, current]))) !== 'unavailable')
        return previous ? difference(previous, current, receipt) : { status: 'fresh', receipt };
    }
  } catch {
    // A cache miss or unavailable private directory must not prevent a full read.
  }
  return { status: 'fresh', receipt: null };
}
