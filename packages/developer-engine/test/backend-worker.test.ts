import { expect, it, vi } from 'vitest';
import { createWorker, openQueue, type JobQueue, type WorkerEvent } from '../src/backend/queue.js';

const job = { id: 'secret-id', payload: 'secret-body', deadlineMs: 2000, maxAttempts: 2 };
function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

it('bounds active claims, drains on stop and reports queue delay separately from handling', async () => {
  let time = 100;
  const now = () => time;
  const queue = await openQueue<string>({ concurrency: 4, leaseMs: 100, now });
  try {
    await queue.enqueue(job);
    await queue.enqueue({ ...job, id: 'next' });
    time = 130;
    const accepted = gate(),
      finished = gate();
    const events: WorkerEvent[] = [];
    const claim = vi.spyOn(queue, 'claim');
    const worker = createWorker(
      queue,
      async () => {
        accepted.resolve();
        await finished.promise;
        time += 7;
      },
      { retryMs: 10, now, concurrency: 1, observe: (event) => events.push(event) },
    );
    const first = worker.runOne();
    expect(await worker.runOne()).toBe(false);
    await accepted.promise;
    expect(await worker.runOne()).toBe(false);
    expect(claim).toHaveBeenCalledOnce();
    const stop = worker.stop();
    finished.resolve();
    expect(await first).toBe(true);
    await stop;
    expect(await worker.runOne()).toBe(false);
    expect(events).toEqual([
      { outcome: 'acknowledged', waitMs: 30, claimMs: 0, processingMs: 7, attempt: 1 },
    ]);
    expect(await queue.status('next')).toBe('done');
    expect(await queue.status(job.id)).toBe('pending');
    for (const concurrency of [-1, 0, 1.1, 10001])
      expect(() =>
        createWorker(queue, () => Promise.resolve(), { retryMs: 1, concurrency }),
      ).toThrow();
  } finally {
    await queue.close();
  }
});

it('reserves the worker slot before invoking a reentrant provider', async () => {
  const queue = await openQueue<string>({ concurrency: 2, leaseMs: 100, now: () => 0 });
  try {
    await queue.enqueue(job);
    const worker = createWorker(queue, () => Promise.resolve(), {
      retryMs: 10,
      concurrency: 1,
      now: () => 0,
    });
    const original = queue.claim.bind(queue);
    let nested: Promise<boolean> | undefined;
    const claims = vi.spyOn(queue, 'claim').mockImplementationOnce(() => {
      nested = worker.runOne();
      return original();
    });
    expect(await worker.runOne()).toBe(true);
    expect(await nested).toBe(false);
    expect(claims).toHaveBeenCalledOnce();
    await worker.stop();
  } finally {
    await queue.close();
  }
});

it('measures redelivery wait from the abandoned lease expiry', async () => {
  let time = 0;
  const now = () => time;
  const queue = await openQueue<string>({ concurrency: 1, leaseMs: 10, now });
  try {
    await queue.enqueue(job);
    expect((await queue.claim())?.untilMs).toBe(10);
    time = 100;
    const events: WorkerEvent[] = [];
    const worker = createWorker(queue, () => Promise.resolve(), {
      now,
      retryMs: 10,
      observe: (event) => events.push(event),
    });
    await worker.runOne();
    await worker.stop();
    expect(events).toEqual([
      { outcome: 'acknowledged', waitMs: 90, claimMs: 0, processingMs: 0, attempt: 2 },
    ]);
  } finally {
    await queue.close();
  }
});

it('measures wait from retry eligibility and isolates reporting errors from delivery', async () => {
  let time = 0;
  const now = () => time;
  const queue = await openQueue<string>({ concurrency: 1, leaseMs: 100, now });
  try {
    await queue.enqueue(job);
    const events: WorkerEvent[] = [];
    const worker = createWorker(
      queue,
      (lease) =>
        lease.attempt === 1 ? Promise.reject(new Error('private reason')) : Promise.resolve(),
      {
        retryMs: 10,
        now,
        observe(event) {
          events.push(event);
          throw new Error('unavailable');
        },
      },
    );
    await worker.runOne();
    expect(await worker.runOne()).toBe(false);
    time = 15;
    await worker.runOne();
    expect(events).toEqual([
      { outcome: 'retried', claimMs: 0, processingMs: 0, attempt: 1, waitMs: 0 },
      { outcome: 'acknowledged', claimMs: 0, processingMs: 0, attempt: 2, waitMs: 5 },
    ]);
    expect(await queue.status(job.id)).toBe('done');
    await worker.stop();
  } finally {
    await queue.close();
  }
});

it('reports provider failures without exposing a token or attempting a second acknowledgement', async () => {
  let time = 20;
  const events: WorkerEvent[] = [];
  const unavailable = () => Promise.reject(new Error('private reason'));
  const ack = vi.fn(unavailable);
  const retry = vi.fn(unavailable);
  const queue: JobQueue<string> = {
    claim: vi
      .fn(() => {
        time += 3;
        return Promise.resolve({ ...job, attempt: 1, token: 'secret-token', untilMs: 100 });
      })
      .mockRejectedValueOnce(new Error('claim failed')),
    ack,
    retry,
    close: () => Promise.resolve(),
    enqueue: () => Promise.resolve(),
    status: () => Promise.resolve(null),
  };
  const worker = createWorker(queue, () => Promise.resolve(), {
    retryMs: 10,
    now: () => time,
    observe: (event) => events.push(event),
  });
  await expect(worker.runOne()).rejects.toThrow('claim failed');
  await expect(worker.runOne()).rejects.toThrow('private reason');
  expect(ack).toHaveBeenCalledOnce();
  expect(retry).not.toHaveBeenCalled();
  expect(events).toEqual([
    { outcome: 'failed', claimMs: 0, processingMs: 0 },
    { outcome: 'failed', claimMs: 3, processingMs: 0, attempt: 1 },
  ]);
  await worker.stop();
});
