import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { memoryCache } from '../src/backend/cache.js';
import { createRequestReader, createRecordCache, type ReadScope } from '../src/backend/data.js';

const scope = { tenant: 'north', actor: 'sam', permissions: 'v1' };
const options = () => ({
  namespace: 'products',
  provider: memoryCache(16),
  capacity: 2,
  ttlMs: 500,
});
function gate<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('request reads', () => {
  it('coalesces one authorized lookup per request without reusing settled results', async () => {
    const db = new DatabaseSync(':memory:');
    try {
      db.exec(`CREATE TABLE products(tenant, owner, id, title);
        INSERT INTO products VALUES('north', 'sam', '1', 'Bread'), ('south', 'sam', '1', 'Salt')`);
      const query = db.prepare('SELECT title FROM products WHERE tenant=? AND owner=? AND id=?');
      const load = vi.fn((context: ReadScope, id: string) =>
        Promise.resolve(query.get(context.tenant, context.actor, id)?.['title']),
      );
      const input = { ...scope };
      const read = createRequestReader(input, load);
      input.tenant = 'south';
      const other = createRequestReader(input, load);
      const denied = createRequestReader({ ...scope, actor: 'another' }, load);
      expect(await Promise.all([read('1'), read('1'), other('1'), denied('1')])).toEqual([
        'Bread',
        'Bread',
        'Salt',
        undefined,
      ]);
      expect(load).toHaveBeenCalledTimes(3);
      db.exec("UPDATE products SET title='Toast' WHERE tenant='north'");
      expect(await read('1')).toBe('Toast');
      expect(load).toHaveBeenCalledTimes(4);
    } finally {
      db.close();
    }
  });

  it('evicts errors, limits pending work and rejects cancellation even for late results', async () => {
    const controller = new AbortController();
    const held = gate<number>();
    const load = vi.fn(() => held.promise).mockRejectedValueOnce(new Error('offline'));
    const read = createRequestReader(scope, load, { limit: 1, signal: controller.signal });
    await expect(Promise.all([read('1'), read('1')])).rejects.toThrow('offline');
    const a = read('1');
    expect(read('1')).toBe(a);
    await expect(read('2')).rejects.toThrow('pending');
    controller.abort();
    await expect(a).rejects.toMatchObject({ name: 'AbortError' });
    held.resolve(12);
    await expect(read('1')).rejects.toMatchObject({ name: 'AbortError' });
    expect(load).toHaveBeenCalledTimes(2);
    expect(() => createRequestReader(scope, load, { limit: 0 })).toThrow();
    expect(() => createRequestReader({ ...scope, tenant: '' }, load)).toThrow();
  });
});

describe('record reuse', () => {
  it('partitions access and retains bounded copies with a checked lifetime', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(100);
    try {
      const load = vi.fn((context: ReadScope, id: string) => Promise.resolve({ ...context, id }));
      const cache = createRecordCache(load, options());
      const [left, right] = await Promise.all([cache.read(scope, 'a'), cache.read(scope, 'a')]);
      left.id = 'changed';
      expect(right.id).toBe('a');
      expect((await cache.read(scope, 'a')).id).toBe('a');
      expect(load).toHaveBeenCalledTimes(1);
      await cache.read(scope, 'b');
      await cache.read(scope, 'a');
      await cache.read(scope, 'c');
      await cache.read(scope, 'b');
      expect(load).toHaveBeenCalledTimes(4);
      now.mockReturnValue(600);
      await cache.read(scope, 'b');
      await cache.read({ ...scope, actor: 'other' }, 'b');
      await cache.read({ ...scope, tenant: 'south' }, 'b');
      await cache.read({ ...scope, permissions: 'v2' }, 'b');
      expect(load).toHaveBeenCalledTimes(8);
    } finally {
      now.mockRestore();
    }
  });

  it('never shares writes or revives a stale fill after a write or identity change', async () => {
    const held = gate<{ count: number }>();
    let count = 1;
    const load = vi.fn(() => Promise.resolve({ count })).mockImplementationOnce(() => held.promise);
    const cache = createRecordCache(load, options());
    const stale = cache.read(scope, 'a');
    await Promise.resolve();
    const rejected = expect(stale).rejects.toMatchObject({ name: 'AbortError' });
    const increment = () => Promise.resolve(++count);
    await Promise.all([cache.write(increment), cache.write(increment)]);
    await rejected;
    expect(await cache.read(scope, 'a')).toEqual({ count: 3 });
    held.resolve({ count: 1 });
    expect(await cache.read(scope, 'a')).toEqual({ count: 3 });
    await cache.invalidate();
    await cache.read(scope, 'a');
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('does not cancel the other caller or start a second fill beyond capacity', async () => {
    const held = gate<{ id: string }>();
    const cache = createRecordCache(() => held.promise, { ...options(), maxPending: 1 });
    const controller = new AbortController();
    const first = cache.read(scope, 'one', controller.signal);
    const remaining = cache.read(scope, 'one');
    controller.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    await expect(cache.read(scope, 'two')).rejects.toThrow('pending');
    held.resolve({ id: 'one' });
    expect(await remaining).toEqual({ id: 'one' });
  });

  it('keeps timed-out provider calls bounded and resumes reuse after settlement', async () => {
    vi.useFakeTimers();
    try {
      const held = gate<void>();
      const memory = memoryCache(4);
      const write = vi.spyOn(memory, 'write').mockImplementationOnce(() => held.promise);
      const invalidate = vi.spyOn(memory, 'invalidate');
      const load = vi.fn((_: ReadScope, id: string) => Promise.resolve({ id }));
      const cache = createRecordCache(load, {
        ...options(),
        provider: memory,
        maxPending: 1,
      });
      for (const id of ['first', 'second', 'third']) {
        const read = cache.read(scope, id);
        await vi.advanceTimersByTimeAsync(100);
        expect(await read).toEqual({ id });
      }
      await cache.invalidate();
      expect(write).toHaveBeenCalledOnce();
      expect(invalidate).not.toHaveBeenCalled();
      held.resolve();
      await vi.advanceTimersByTimeAsync(0);
      await cache.read(scope, 'last');
      await cache.read(scope, 'last');
      expect(write).toHaveBeenCalledTimes(2);
      expect(load).toHaveBeenCalledTimes(4);
      await cache.invalidate();
      expect(invalidate).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores broken providers, retries source failures and rejects invalid bounds', async () => {
    const fail = () => {
      throw new Error('cache unavailable');
    };
    const load = vi
      .fn(() => Promise.resolve({ id: 'a' }))
      .mockRejectedValueOnce(new Error('offline'));
    const cache = createRecordCache(load, {
      ...options(),
      provider: { read: fail, write: fail, invalidate: fail },
    });
    await expect(cache.read(scope, 'a')).rejects.toThrow('offline');
    expect(await cache.read(scope, 'a')).toEqual({ id: 'a' });
    expect(await cache.read(scope, 'a')).toEqual({ id: 'a' });
    await cache.invalidate();
    expect(load).toHaveBeenCalledTimes(3);
    for (const invalid of [
      { namespace: 'a:b' },
      { ttlMs: 0 },
      { capacity: Infinity },
      { maxPending: 1.1 },
    ])
      expect(() => createRecordCache(load, { ...options(), ...invalid })).toThrow();
  });
});
