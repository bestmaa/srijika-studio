import { createHash } from 'node:crypto';
import type { CacheProvider } from './runtime-bindings.js';
export type { CacheBinding, CacheProvider, CacheScope } from './runtime-bindings.js';

interface Entry {
  key: string;
  value: string;
  until: number;
}
function capacity(n: number) {
  if (!Number.isSafeInteger(n) || n < 1 || n > 1000000)
    throw new RangeError('Invalid cache capacity.');
}
function entry(key: string, value: string, ttlMs: number): Entry {
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > 86400000)
    throw new RangeError('Invalid cache lifetime.');
  return { key, value, until: Date.now() + ttlMs };
}

export function memoryCache(limit: number = 256): CacheProvider {
  capacity(limit);
  const rows = new Map<string, Entry>();
  return {
    read(key) {
      const row = rows.get(key);
      if (!row) return null;
      rows.delete(key);
      if (row.until <= Date.now()) return null;
      rows.set(key, row);
      return row.value;
    },
    write(key, value, ttlMs) {
      const row = entry(key, value, ttlMs);
      rows.delete(key);
      if (rows.size >= limit) rows.delete(rows.keys().next().value!);
      rows.set(key, row);
    },
    invalidate(namespace) {
      for (const key of rows.keys()) if (key.startsWith(namespace + ':')) rows.delete(key);
    },
  };
}

export function slotCache(limit: number = 256): CacheProvider {
  capacity(limit);
  const slots = new Map<number, Entry>();
  const index = (key: string) => createHash('sha256').update(key).digest().readUInt32BE() % limit;
  return {
    read(key) {
      const id = index(key);
      const row = slots.get(id);
      if (!row || row.key !== key) return null;
      if (row.until > Date.now()) return row.value;
      slots.delete(id);
      return null;
    },
    write(key, value, ttlMs) {
      slots.set(index(key), entry(key, value, ttlMs));
    },
    invalidate(namespace) {
      for (const [id, row] of slots) if (row.key.startsWith(namespace + ':')) slots.delete(id);
    },
  };
}
