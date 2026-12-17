import type { Handler, JobQueue, JobWorker } from '../queue.js';
import { integer } from './limits.js';

export function worker<T>(
  queue: JobQueue<T>,
  handle: Handler<T>,
  retryMs: number,
  now = Date.now,
): JobWorker {
  integer(retryMs);
  const active = new Set<Promise<boolean>>();
  let stopped = false;
  async function processOne() {
    const job = await queue.claim();
    if (!job) return false;
    const left = job.untilMs - integer(now());
    if (left <= 0) throw new Error('Lease expired before delivery.');
    const signal = AbortSignal.timeout(integer(left, 1, 2147483647));
    try {
      await handle(job, signal);
    } catch {
      await queue.retry(job.token, retryMs);
      return true;
    }
    await queue.ack(job.token);
    return true;
  }
  return {
    runOne() {
      if (stopped) return Promise.resolve(false);
      const task = processOne().finally(() => active.delete(task));
      active.add(task);
      return task;
    },
    async stop() {
      stopped = true;
      await Promise.allSettled(active);
    },
  };
}
