import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { ReadScope, RecordDelta, SyncOptions } from '../data.js';
import { label, limit, snapshot } from './limits.js';

interface State<T> {
  revision: string;
  records: Map<string, T>;
  history: { before: string; ids: string[] }[];
  retained: number;
}

function collect<T extends { id: string }>(rows: readonly T[], maxRecords: number) {
  if (rows.length > maxRecords) throw new RangeError('Too many records.');
  const result = new Map<string, T>();
  let bytes = 0;
  for (const row of rows) {
    const key = label(row.id);
    if (result.has(key)) throw new TypeError('Duplicate record.');
    const text = JSON.stringify(row);
    bytes += Buffer.byteLength(text);
    if (bytes > 1048576) throw new RangeError('Snapshot exceeds 1 MiB.');
    const value = JSON.parse(text) as T;
    if (!isDeepStrictEqual(value, row)) throw new TypeError('Expected plain JSON records.');
    result.set(key, value);
  }
  return result;
}

function update<T>(state: State<T>, next: Map<string, T>, maxChanges: number) {
  const ids: string[] = [];
  for (const [key, row] of next) if (!isDeepStrictEqual(state.records.get(key), row)) ids.push(key);
  for (const key of state.records.keys()) if (!next.has(key)) ids.push(key);
  if (!ids.length) return;
  state.history.push({ before: state.revision, ids });
  state.retained += ids.length;
  while (state.retained > maxChanges) state.retained -= state.history.shift()!.ids.length;
  state.records = next;
  state.revision = randomUUID();
}

export function recordSync<T extends { id: string }>(options: SyncOptions) {
  const maxScopes = limit(options.maxScopes, 64);
  const maxRecords = limit(options.maxRecords, 10000);
  const maxChanges = limit(options.maxChanges, 10000);
  const scopes = new Map<string, State<T>>();
  return (scope: ReadScope, rows: readonly T[], since?: string): RecordDelta<T> => {
    const partition = JSON.stringify(snapshot(scope));
    const next = collect(rows, maxRecords);
    let state = scopes.get(partition);
    if (state) {
      update(state, next, maxChanges);
      scopes.delete(partition);
    } else {
      if (scopes.size >= maxScopes) scopes.delete(scopes.keys().next().value!);
      state = { revision: randomUUID(), records: next, history: [], retained: 0 };
    }
    scopes.set(partition, state);
    const { revision, records, history } = state;
    if (since === revision) return { kind: 'delta', revision, records: [], removed: [] };
    const from = history.findIndex((change) => change.before === since);
    if (from < 0)
      return {
        kind: 'full',
        revision,
        records: structuredClone([...records.values()]),
        removed: [],
      };
    const changed = new Set(history.slice(from).flatMap((change) => change.ids));
    const delta: RecordDelta<T> = { kind: 'delta', revision, records: [], removed: [] };
    for (const key of changed) {
      const row = records.get(key);
      if (row === undefined) delta.removed.push(key);
      else delta.records.push(structuredClone(row));
    }
    return delta;
  };
}
