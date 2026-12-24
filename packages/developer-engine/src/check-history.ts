import { digest } from './backend/impact.js';
import { privateCacheFile } from './backend/impact-cache-storage.js';
import type { SrijikaProjectFileSystem } from './project-filesystem.js';

type Source = [file: string, content: string];
interface RecordEntry {
  key: string;
  verified: { checked: number; files: Source[] | null } | null;
  failures: string[];
}

const maxFiles = 4096;
const fingerprint = (value: unknown) => digest(JSON.stringify(value));
const hash = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
function valid(value: unknown): value is RecordEntry {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 3) return false;
  const { key, verified, failures } = value as Partial<RecordEntry>;
  return (
    hash(key) &&
    Array.isArray(failures) &&
    failures.length <= 8 &&
    failures.every(hash) &&
    (verified === null ||
      (!!verified &&
        Object.keys(verified).length === 2 &&
        Number.isSafeInteger(verified.checked) &&
        verified.checked >= 0 &&
        (verified.files === null ||
          (Array.isArray(verified.files) &&
            verified.files.length <= maxFiles &&
            verified.files.every(
              (row) => Array.isArray(row) && row.length === 2 && row.every(hash),
            )))))
  );
}

function parse(body: string): RecordEntry[] {
  try {
    const data: unknown = JSON.parse(body);
    if (
      Array.isArray(data) &&
      data.length === 2 &&
      Array.isArray(data[1]) &&
      data[1].length <= 8 &&
      data[1].every(valid) &&
      fingerprint(data[1]) === data[0]
    )
      return data[1];
  } catch {
    // Missing or damaged history cannot establish an earlier result.
  }
  return [];
}

export type CheckHistoryMode = 'save' | 'clear' | 'off';

export async function compareChecks(
  fs: SrijikaProjectFileSystem,
  mode: CheckHistoryMode,
  scope: unknown,
  current: {
    status: 'passed' | 'failed' | 'incomplete';
    checked: number;
    signature: unknown;
    files: Map<string, string> | null;
  },
) {
  const changed = new Set<string>();
  const empty = (storage: string) => ({
    changed,
    history: { storage, lastVerified: null, priorMatches: null },
  });
  if (mode === 'off') return empty('off');
  const key = 'report-' + digest(fs.root);
  if (mode === 'clear') {
    try {
      await privateCacheFile(key, true);
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT'))
        return empty('unavailable');
    }
    return empty('cleared');
  }
  const file = await privateCacheFile(key, false).catch(() => undefined);
  if (!file) return empty('unavailable');
  const { dev, ino, birthtimeMs } = await fs.inspectDirectory(fs.root);
  const id = fingerprint([1, fs.root, dev, ino, birthtimeMs, scope]);
  const entries = parse(file.original);
  const record = entries.find((row) => row.key === id) ?? {
    key: id,
    verified: null,
    failures: [] as string[],
  };
  const files = current.files && current.files.size <= maxFiles ? current.files : null;
  const previous = record.verified;
  let edits = null;
  if (previous?.files && files) {
    const base = new Map(previous.files);
    let added = 0,
      modified = 0;
    for (const [path, hash] of files) {
      const name = digest(path);
      const before = base.get(name);
      if (before !== hash) {
        changed.add(path);
        if (before === undefined) added++;
        else modified++;
      }
      base.delete(name);
    }
    edits = { added, modified, removed: base.size };
  }
  const signature = fingerprint(current.signature);
  const priorMatches =
    current.status === 'failed' ? record.failures.filter((key) => key === signature).length : null;
  if (current.status === 'passed') {
    record.verified = {
      checked: current.checked,
      files: files ? [...files].map(([path, hash]): Source => [digest(path), hash]) : null,
    };
    record.failures = [];
  } else if (current.status === 'failed') {
    record.failures = [...record.failures.slice(-7), signature];
  }
  const next = [...entries.filter((row) => row.key !== id).slice(-7), record];
  const saved = await file
    .save(JSON.stringify([fingerprint(next), next]))
    .catch(() => 'unavailable');
  return {
    changed,
    history: {
      storage: saved === 'unavailable' ? 'unavailable' : 'saved',
      lastVerified: previous ? { checked: previous.checked, edits } : null,
      priorMatches,
    },
  };
}
