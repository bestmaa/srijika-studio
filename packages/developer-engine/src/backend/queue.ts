import { worker } from './queue/worker.js';

export type JobStatus = 'pending' | 'leased' | 'done' | 'expired' | 'exhausted';
export interface Job<T> {
  readonly id: string;
  readonly payload: T;
  readonly deadlineMs: number;
  readonly maxAttempts: number;
}
export interface Lease<T> extends Job<T> {
  readonly attempt: number;
  readonly readyAtMs?: number;
  readonly token: string;
  readonly untilMs: number;
}
export interface JobQueue<T> {
  enqueue(job: Job<T>): Promise<void>;
  claim(): Promise<Lease<T> | null>;
  ack(token: string): Promise<void>;
  retry(token: string, delayMs: number): Promise<void>;
  status(id: string): Promise<JobStatus | null>;
  close(): Promise<void>;
}
export interface QueueConfig {
  path?: string;
  concurrency: number;
  leaseMs: number;
  now?: () => number;
}
export interface JobWorker {
  runOne(): Promise<boolean>;
  stop(): Promise<void>;
}
export interface WorkerEvent {
  outcome: 'acknowledged' | 'retried' | 'failed';
  claimMs: number;
  waitMs?: number;
  attempt?: number;
  processingMs: number;
}
export interface WorkerOptions {
  retryMs: number;
  concurrency?: number;
  now?: () => number;
  observe?: (event: Readonly<WorkerEvent>) => void;
}
export type Handler<T> = (lease: Lease<T>, signal: AbortSignal) => Promise<void>;
export async function openQueue<T>(options: QueueConfig): Promise<JobQueue<T>> {
  const { sqliteQueue } = await import('./queue/sqlite.js');
  return sqliteQueue<T>(options);
}
export function createWorker<T>(
  queue: JobQueue<T>,
  handler: Handler<T>,
  options: WorkerOptions,
): JobWorker {
  return worker(queue, handler, options);
}
