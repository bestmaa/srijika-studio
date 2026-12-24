import { privateCacheFile } from './impact-cache-storage.js';
import { digest } from './impact.js';

export interface SessionRecord {
  key: string;
  page: string;
  rows: string[];
  expires: number;
}

export const sessionLifetime = 15 * 60 * 1000;
const capacity = 32;
const memory = new Map<string, SessionRecord[]>();
const pending = new Map<string, Promise<void>>();

const hash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function valid(record: unknown): record is SessionRecord {
  if (!record || typeof record !== 'object' || Object.keys(record).length !== 4) return false;
  const { key, page, rows, expires } = record as Partial<SessionRecord>;
  return (
    hash(key) &&
    hash(page) &&
    Array.isArray(rows) &&
    rows.length <= 100 &&
    rows.every(hash) &&
    Number.isSafeInteger(expires)
  );
}

function decode(source: string): SessionRecord[] {
  if (!source) return [];
  try {
    const data: unknown = JSON.parse(source);
    if (
      Array.isArray(data) &&
      data.length === 2 &&
      Array.isArray(data[1]) &&
      data[1].length <= capacity &&
      data[1].every(valid) &&
      data[0] === digest(JSON.stringify(data[1]))
    )
      return data[1];
  } catch {
    // Truncated or obsolete receipts are cold misses.
  }
  return [];
}

// Serialize readers and clears per project. Independent processes replace files atomically.
// A racing replacement can lose a receipt, in which case the next read sends a full page.
async function exclusive<T>(project: string, work: () => Promise<T>) {
  const result = (pending.get(project) ?? Promise.resolve()).then(work);
  const tail = result.then(
    () => undefined,
    () => undefined,
  );
  pending.set(project, tail);
  try {
    return await result;
  } finally {
    if (pending.get(project) === tail) pending.delete(project);
  }
}

export function clearSessions(project: string) {
  return exclusive(project, async () => {
    memory.delete(project);
    try {
      await privateCacheFile('session-' + project, true);
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT'))
        throw new Error('Could not safely clear context sessions.', { cause: error });
    }
  });
}

export function rememberSession(
  project: string,
  disk: boolean,
  current: SessionRecord,
  ack: string | undefined,
) {
  return exclusive(project, async () => {
    const file = disk ? await privateCacheFile('session-' + project, false) : undefined;
    if (disk && !file) return;
    const now = Date.now();
    const live = (file ? decode(file.original) : (memory.get(project) ?? [])).filter(
      ({ expires }) => expires > now && expires <= now + sessionLifetime,
    );
    const previous = live.find((row) => row.key === current.key && row.page === ack);
    // Acknowledging a page does not renew its lifetime.
    if (!live.some((row) => row.key === current.key && row.page === current.page))
      live.push(current);
    const next = live.slice(-capacity);
    if (file) {
      if ((await file.save(JSON.stringify([digest(JSON.stringify(next)), next]))) === 'unavailable')
        return;
    } else {
      memory.delete(project);
      memory.set(project, next);
      if (memory.size > 8) memory.delete(memory.keys().next().value!);
    }
    return previous;
  });
}
