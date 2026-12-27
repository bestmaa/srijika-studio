import { randomBytes, randomUUID } from 'node:crypto';
import type { ReadScope, RecordCache, RecordCacheOptions, RecordReader } from '../data.js';
import type { Row } from '../runtime-bindings.js';
import { decode, digest, encode } from '../cache/envelope.js';
import { cancellable, label, limit, snapshot, waitFor } from './limits.js';

function providerCalls(maxPending: number) {
  let active = 0;
  return async function optional<T>(work: () => T | Promise<T>) {
    if (active >= maxPending) return;
    active++;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), 100);
      });
      // Timed-out calls still occupy a slot until the provider actually settles.
      const task = Promise.resolve()
        .then(work)
        .finally(() => {
          active--;
        });
      return await Promise.race([task, timeout]);
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  };
}

export function recordCache<T extends Row>(
  load: RecordReader<T>,
  options: RecordCacheOptions,
): RecordCache<T> {
  const { namespace, provider } = options;
  if (typeof namespace !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/u.test(namespace))
    throw new TypeError('Invalid record cache namespace.');
  const ttlMs = limit(options.ttlMs, 86400000);
  const capacity = limit(options.capacity, 100000);
  const maxPending = limit(options.maxPending ?? 64, 1024);
  const optional = providerCalls(maxPending);
  const secret = randomBytes(32);
  const entries = new Map<string, string>();
  const pending = new Map<string, Promise<T>>();
  let loading = 0;
  let generation = new AbortController();

  async function fill(scope: ReadScope, key: string, id: string, signal: AbortSignal) {
    const address = entries.get(id);
    if (address) {
      const hit = await optional(async () =>
        decode(secret, address, await provider.read(address), ttlMs),
      );
      signal.throwIfAborted();
      if (hit && entries.get(id) === address) {
        entries.delete(id);
        entries.set(id, address);
        return hit as T;
      }
      if (entries.get(id) === address) entries.delete(id);
    }
    if (loading >= maxPending) throw new RangeError('Too many pending reads.');
    loading++;
    let row: T;
    try {
      row = await load(scope, key, signal);
    } finally {
      loading--;
    }
    signal.throwIfAborted();
    // A late provider write can only populate its own address, never a newer fill.
    const target = namespace + ':' + randomUUID();
    const value = encode(secret, target, Date.now() + ttlMs, row);
    if (value) {
      const stored = await optional(async () => {
        await provider.write(target, value, ttlMs);
        return true;
      });
      signal.throwIfAborted();
      if (!stored) return row;
      if (entries.size >= capacity) entries.delete(entries.keys().next().value!);
      entries.set(id, target);
    }
    return row;
  }

  async function invalidate() {
    const old = generation;
    generation = new AbortController();
    entries.clear();
    pending.clear();
    old.abort();
    await optional(() => provider.invalidate(namespace));
  }

  return {
    async read(scope, key, signal) {
      const context = snapshot(scope);
      signal?.throwIfAborted();
      const id = digest(secret, JSON.stringify([context, label(key)]));
      const current = generation.signal;
      let flight = pending.get(id);
      if (!flight) {
        if (pending.size >= maxPending) throw new RangeError('Too many pending reads.');
        const task = cancellable(current, () => fill(context, key, id, current)).finally(() => {
          if (pending.get(id) === task) pending.delete(id);
        });
        pending.set(id, task);
        flight = task;
      }
      const row = await (signal ? waitFor(signal, flight) : flight);
      current.throwIfAborted();
      signal?.throwIfAborted();
      return structuredClone(row);
    },
    invalidate,
    async write(operation) {
      try {
        return await operation();
      } finally {
        await invalidate();
      }
    },
  };
}
