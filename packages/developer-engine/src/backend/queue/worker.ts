import type { Handler, JobQueue, JobWorker, Lease, WorkerEvent, WorkerOptions } from '../queue.js';
import { integer } from './limits.js';

export function worker<T>(
  queue: JobQueue<T>,
  handle: Handler<T>,
  { retryMs, now = Date.now, concurrency = 10000, observe }: WorkerOptions,
): JobWorker {
  integer(retryMs);
  integer(concurrency, 1, 10000);
  const active = new Set<Promise<boolean>>();
  let stopped = false;

  async function processOne() {
    const start = integer(now());
    let claimed: number | undefined;
    let job: Lease<T> | null | undefined;
    let outcome: WorkerEvent['outcome'] = 'failed';
    try {
      job = await queue.claim();
      if (!job) return false;
      claimed = integer(now());
      const left = job.untilMs - claimed;
      if (left <= 0) throw new Error('Lease expired before delivery.');
      const signal = AbortSignal.timeout(integer(left, 1, 2147483647));
      try {
        await handle(job, signal);
      } catch {
        await queue.retry(job.token, retryMs);
        outcome = 'retried';
        return true;
      }
      await queue.ack(job.token);
      outcome = 'acknowledged';
      return true;
    } finally {
      if (observe && job !== null) {
        try {
          const end = integer(now());
          const event: WorkerEvent = {
            outcome,
            claimMs: Math.max(0, (claimed ?? end) - start),
            processingMs: claimed === undefined ? 0 : Math.max(0, end - claimed),
          };
          if (job) event.attempt = job.attempt;
          if (job?.readyAtMs !== undefined && claimed !== undefined)
            event.waitMs = Math.max(0, claimed - integer(job.readyAtMs));
          void Promise.resolve(observe(event)).catch(() => {});
        } catch {
          // Reporting cannot change the delivery outcome.
        }
      }
    }
  }
  return {
    runOne() {
      if (stopped || active.size >= concurrency) return Promise.resolve(false);
      const task = Promise.resolve()
        .then(processOne)
        .finally(() => active.delete(task));
      active.add(task);
      return task;
    },
    async stop() {
      stopped = true;
      await Promise.allSettled(active);
    },
  };
}
