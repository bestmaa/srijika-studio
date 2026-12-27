import type { CacheProvider, Row } from './runtime-bindings.js';
import { requestReader } from './data/request.js';
import { recordCache } from './data/records.js';

export interface ReadScope {
  readonly tenant: string;
  readonly actor: string;
  readonly permissions: string;
}
export interface ReadOptions {
  limit?: number;
  signal?: AbortSignal;
}
export type RecordReader<T> = (scope: ReadScope, key: string, signal: AbortSignal) => Promise<T>;

/** Bind one authorized read operation to one request. Completed work is never retained. */
export function createRequestReader<T>(
  scope: ReadScope,
  read: RecordReader<T>,
  options: ReadOptions = {},
): (key: string) => Promise<T> {
  return requestReader(scope, read, options);
}

export interface RecordCacheOptions {
  namespace: string;
  provider: CacheProvider;
  ttlMs: number;
  capacity: number;
  maxPending?: number;
}
export interface RecordCache<T> {
  read(scope: ReadScope, key: string, signal?: AbortSignal): Promise<T>;
  invalidate(): Promise<void>;
  write<R>(operation: () => Promise<R>): Promise<R>;
}

/** Use one coordinator per namespace and read projection. Recheck access before each call. */
export function createRecordCache<T extends Row>(
  read: RecordReader<T>,
  options: RecordCacheOptions,
): RecordCache<T> {
  return recordCache(read, options);
}
