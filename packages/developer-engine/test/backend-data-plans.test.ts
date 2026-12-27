import { expect, it, vi } from 'vitest';
import { createBatchReader, scheduleReads, type ReadScope } from '../src/backend/data.js';

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it('starts eligible reads as slots open and returns input order even with forward references', async () => {
  const started = gate();
  const release = gate();
  const calls: string[] = [];
  const result = scheduleReads<number>(
    [
      {
        id: 'total',
        after: ['b', 'c'],
        read: (_, values) => {
          calls.push('total');
          expect([...values.keys()]).toEqual(['b', 'c']);
          started.resolve();
          return Promise.resolve(values.get('b')! + values.get('c')!);
        },
      },
      {
        id: 'a',
        read: async () => {
          calls.push('a');
          await release.promise;
          return 1;
        },
      },
      {
        id: 'b',
        read: () => {
          calls.push('b');
          return Promise.resolve(2);
        },
      },
      {
        id: 'c',
        read: () => {
          calls.push('c');
          return Promise.resolve(3);
        },
      },
    ],
    { concurrency: 2 },
  );
  await started.promise;
  expect(calls).toEqual(['a', 'b', 'c', 'total']);
  release.resolve();
  await expect(result).resolves.toEqual([5, 1, 2, 3]);
  await expect(scheduleReads([], { concurrency: 1 })).resolves.toEqual([]);
});

it('validates the complete graph before dispatch and cancels peers on failure', async () => {
  const read = vi.fn(() => Promise.resolve('ok'));
  const first = { id: 'read', read };
  for (const tasks of [
    [first, first],
    [first, { id: 'extra', after: ['missing'], read }],
    [first, { id: 'cyclic', after: ['cyclic'], read }],
    [first, { id: 'extra', after: ['read', 'read'], read }],
    Array.from({ length: 257 }, (_, i) => ({ id: String(i), read })),
  ])
    await expect(scheduleReads(tasks, { concurrency: 2 })).rejects.toThrow();
  await expect(scheduleReads([first], { concurrency: 0 })).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();

  const cancelled = vi.fn();
  const result = scheduleReads(
    [
      {
        id: 'slow',
        read: (signal) => {
          signal.addEventListener('abort', cancelled);
          return new Promise<string>(() => {});
        },
      },
      { id: 'failed', read: () => Promise.reject(new Error('offline')) },
      { id: 'dependent', after: ['failed'], read },
      { id: 'queued', read },
    ],
    { concurrency: 2 },
  );
  await expect(result).rejects.toThrow('offline');
  expect(cancelled).toHaveBeenCalledOnce();
  expect(read).not.toHaveBeenCalled();
});

it('observes same-turn failures before starting queued or newly eligible reads', async () => {
  const next = vi.fn(() => Promise.resolve(3));
  for (const fail of [
    () => Promise.reject(new Error('offline')),
    async () => {
      await Promise.resolve();
      throw new Error('offline');
    },
  ]) {
    await expect(
      scheduleReads(
        [
          { id: 'first', read: () => Promise.resolve(1) },
          { id: 'failed', read: fail },
          { id: 'queued', read: next },
          { id: 'dependent', after: ['first'], read: next },
        ],
        { concurrency: 2 },
      ),
    ).rejects.toThrow('offline');
    await new Promise<void>((done) => setImmediate(done));
    expect(next).not.toHaveBeenCalled();
  }
});

it('rejects cancellation without waiting for non-cooperative reads or starting another task', async () => {
  const controller = new AbortController();
  const started = gate();
  const held = gate();
  const after = vi.fn(() => Promise.resolve());
  const result = scheduleReads(
    [
      {
        id: 'slow',
        read: () => {
          started.resolve();
          return held.promise;
        },
      },
      { id: 'later', read: after },
    ],
    { concurrency: 1, signal: controller.signal },
  );
  await started.promise;
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  held.resolve();
  await expect(
    scheduleReads([{ id: 'never', read: after }], { concurrency: 1, signal: controller.signal }),
  ).rejects.toThrow();
  expect(after).not.toHaveBeenCalled();
});

const scope = { tenant: 'north', actor: 'sam', permissions: '1' };
it('batches unique scoped keys, restores order and reports missing records', async () => {
  const load = vi.fn((s: ReadScope, keys: readonly string[]) =>
    Promise.resolve(
      new Map(
        keys
          .filter((k) => k !== 'missing')
          .reverse()
          .map((k) => [k, [s.tenant, s.actor, k].join('/')]),
      ),
    ),
  );
  const reader = (s: ReadScope) => createBatchReader(s, load, { batchSize: 2 });
  const get = reader(scope);
  const list = Promise.all(['2', 'missing', '1', '2', '3'].map(get));
  const south = reader({ ...scope, tenant: 'south' })('2');
  const other = reader({ ...scope, actor: 'kim' })('2');
  expect(await list).toEqual([
    'north/sam/2',
    undefined,
    'north/sam/1',
    'north/sam/2',
    'north/sam/3',
  ]);
  expect(await south).toBe('south/sam/2');
  expect(await other).toBe('north/kim/2');
  expect(load.mock.calls.map(([, keys]) => keys)).toEqual([
    ['2', 'missing'],
    ['2'],
    ['2'],
    ['1', '3'],
  ]);
});

it('limits pending keys, isolates failed batches and discards cancelled work', async () => {
  const load = vi
    .fn(() =>
      Promise.resolve(
        new Map([
          ['a', 1],
          ['b', 2],
        ]),
      ),
    )
    .mockRejectedValueOnce(new Error('offline'));
  const read = createBatchReader(scope, load, { batchSize: 1, limit: 2 });
  const first = read('a');
  expect(read('a')).toBe(first);
  const next = read('b');
  await expect(read('overflow')).rejects.toThrow('pending');
  await expect(first).rejects.toThrow('offline');
  expect(await next).toBe(2);
  expect(await read('a')).toBe(1);
  expect(() => createBatchReader(scope, load, { batchSize: 0 })).toThrow();
  const controller = new AbortController();
  const started = gate();
  const held = gate();
  const slow = vi.fn(async () => {
    started.resolve();
    await held.promise;
    return new Map();
  });
  const cancelled = createBatchReader(scope, slow, { batchSize: 1, signal: controller.signal });
  const results = Promise.allSettled(['x', 'y'].map(cancelled));
  await started.promise;
  controller.abort();
  expect((await results).map((item) => item.status)).toEqual(['rejected', 'rejected']);
  held.resolve();
  expect(slow).toHaveBeenCalledOnce();
});
