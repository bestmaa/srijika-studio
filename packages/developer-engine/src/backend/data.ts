import { recordSync } from './data/sync.js';
import { schedule } from './data/schedule.js';
import { batchReader } from './data/batch.js';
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

export interface ReadTask<T> {
  id: string;
  after?: readonly string[];
  read: (signal: AbortSignal, dependencies: ReadonlyMap<string, T>) => Promise<T>;
}
export interface ScheduleOptions {
  concurrency: number;
  signal?: AbortSignal;
}

/** Validate the complete graph, then start ready reads up to the concurrency limit. */
export function scheduleReads<T>(
  tasks: readonly ReadTask<T>[],
  options: ScheduleOptions,
): Promise<T[]> {
  return schedule(tasks, options);
}

export interface BatchOptions extends ReadOptions {
  batchSize: number;
}
export type BatchReader<T> = (
  scope: ReadScope,
  keys: readonly string[],
  signal: AbortSignal,
) => Promise<ReadonlyMap<string, T>>;

/** Group keys submitted together to one request and one read operation. */
export function createBatchReader<T>(
  scope: ReadScope,
  read: BatchReader<T>,
  options: BatchOptions,
): (key: string) => Promise<T | undefined> {
  return batchReader(scope, read, options);
}

export interface SyncOptions {
  maxScopes: number;
  maxRecords: number;
  maxChanges: number;
}
export interface RecordDelta<T> {
  kind: 'full' | 'delta';
  revision: string;
  records: T[];
  removed: string[];
}

/** Compare complete authorized snapshots in commit order, one collection per instance. */
export function createRecordSync<T extends { id: string }>(
  options: SyncOptions,
): (scope: ReadScope, records: readonly T[], since?: string) => RecordDelta<T> {
  return recordSync<T>(options);
}
