import { expect, it } from 'vitest';
import { createRecordSync } from '../src/backend/data.js';

const options = { maxRecords: 20, maxScopes: 3, maxChanges: 5 };
const scope = { tenant: 'north', actor: 'sam', permissions: 'v1' };
const a = { id: 'a', value: 1 };
const b = { id: 'b', value: 2 };
const c = { id: 'c', value: 3 };
const syncRecords = () => createRecordSync<typeof a>(options);

it('replays current changes and removals, including deletion and later reappearance', () => {
  const sync = syncRecords();
  const initial = sync(scope, [a, b]);
  expect(initial).toMatchObject({ kind: 'full', records: [a, b], removed: [] });
  initial.records[0]!.value = 10;
  expect(sync(scope, [b, a], initial.revision)).toEqual({
    kind: 'delta',
    revision: initial.revision,
    records: [],
    removed: [],
  });
  const revised = { id: 'a', value: 5 };
  const change = sync(scope, [revised, c], initial.revision);
  expect(change).toMatchObject({ kind: 'delta', records: [revised, c], removed: ['b'] });
  expect(sync(scope, [revised, c], initial.revision)).toEqual(change);
  const restored = sync(scope, [revised, b], initial.revision);
  expect(restored).toMatchObject({ kind: 'delta', records: [revised, b], removed: ['c'] });
  expect(sync(scope, [revised, b], change.revision)).toEqual({
    kind: 'delta',
    revision: restored.revision,
    records: [b],
    removed: ['c'],
  });
  expect(sync(scope, [], restored.revision)).toMatchObject({
    kind: 'delta',
    records: [],
    removed: ['a', 'b'],
  });
});

it('replaces a stale or unrelated snapshot without disclosing previous IDs', () => {
  const sync = createRecordSync<typeof a>({ ...options, maxChanges: 1 });
  const initial = sync(scope, [a, b]);
  const fresh = sync(scope, [b], initial.revision);
  expect(sync(scope, [c], initial.revision)).toMatchObject({
    kind: 'full',
    records: [c],
    removed: [],
  });
  expect(sync(scope, [c], fresh.revision).kind).toBe('full');
  const latest = sync(scope, [c]);
  for (const other of [{ actor: 'kim' }, { tenant: 'south' }, { permissions: 'v2' }]) {
    const hidden = sync({ ...scope, ...other }, [], latest.revision);
    expect(hidden).toMatchObject({ kind: 'full', records: [], removed: [] });
    expect(hidden.revision).not.toBe(latest.revision);
  }
  expect(sync(scope, [c], latest.revision).kind).toBe('full');
  expect(sync(scope, [c], 'unknown').kind).toBe('full');
});

it('bounds each snapshot and leaves valid history intact on malformed updates', () => {
  for (const invalid of [{ maxRecords: 0 }, { maxChanges: Infinity }, { maxScopes: 1000 }])
    expect(() => createRecordSync({ ...options, ...invalid })).toThrow();
  const sync = syncRecords();
  const { revision } = sync(scope, [a]);
  expect(() => sync(scope, [a, a])).toThrow('Duplicate');
  expect(() => sync(scope, [{ id: '', value: 1 }])).toThrow();
  expect(() => sync(scope, [{ id: 'x', value: NaN }])).toThrow('JSON');
  expect(() =>
    sync(
      scope,
      Array.from({ length: 21 }, (_, i) => ({ id: String(i), value: i })),
    ),
  ).toThrow();
  const oversized = { ...b, title: 'x'.repeat(1048576) };
  expect(() => sync(scope, [oversized])).toThrow('MiB');
  expect(sync(scope, [a], revision)).toEqual({ kind: 'delta', revision, records: [], removed: [] });
});
