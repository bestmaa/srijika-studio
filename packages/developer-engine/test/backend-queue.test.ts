import { mkdtemp, realpath, rm, readFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MessageChannel } from 'node:worker_threads';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { port } from '../../../examples/job-queue/port.ts';
import { serve } from '../../../examples/job-queue/serve.ts';
import { createWorker, openQueue, type Job, type JobQueue } from '../src/backend/queue.js';

interface Payload {
  order: string;
  state: string;
}
const message: Job<Payload> = {
  id: 'ready-7',
  payload: { order: '7', state: 'ready' },
  deadlineMs: 10000,
  maxAttempts: 3,
};
const close: (() => unknown)[] = [];
let time = 100;
const now = () => time;
function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}
const config = { leaseMs: 100, concurrency: 1, now };

async function local(path?: string) {
  const q = await openQueue<Payload>({ ...config, ...(path ? { path } : {}) });
  close.push(() => q.close());
  return q;
}
async function remote() {
  const q = await local();
  const { port1, port2 } = new MessageChannel();
  const stop = serve(port1, q);
  const external = port<Payload>(port2);
  close.push(stop, () => external.close());
  return external;
}
async function durable() {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'sj-jobs-')));
  close.push(() => rm(dir, { recursive: true, force: true }));
  return join(dir, 'pending.sqlite');
}
afterEach(async () => {
  time = 100;
  for (const task of close.splice(0).reverse()) await task();
});

describe.each(['local', 'external'])('%s queue', (name) => {
  const connect: () => Promise<JobQueue<Payload>> = name === 'local' ? local : remote;
  it('retains one payload and one idempotency key through duplicate delivery', async () => {
    const q = await connect();
    expect(await q.status(message.id)).toBeNull();
    await q.enqueue(message);
    await q.enqueue({ ...message, payload: { state: 'ready', order: '7' }, deadlineMs: 101 });
    await expect(
      q.enqueue({ ...message, payload: { order: '8', state: 'ready' } }),
    ).rejects.toThrow();
    const first = (await q.claim())!;
    expect(first).toMatchObject({ ...message, attempt: 1, untilMs: 200 });
    expect(await q.status(message.id)).toBe('leased');
    const handled = new Set<string>([first.id]);
    first.payload.order = 'mutation';
    time = 200;
    const second = (await q.claim())!;
    expect(second).toMatchObject({ ...message, attempt: 2 });
    expect(second.token).not.toBe(first.token);
    handled.add(second.id);
    await expect(q.ack(first.token)).rejects.toThrow();
    await expect(q.retry(first.token, 1)).rejects.toThrow();
    await q.ack(second.token);
    await q.enqueue(message);
    expect(await q.status(message.id)).toBe('done');
    expect(await q.claim()).toBeNull();
    expect(handled.size).toBe(1);
  });
  it('enforces deadlines for new, leased and delayed jobs', async () => {
    const q = await connect();
    await q.enqueue({ ...message, deadlineMs: 100 });
    await q.enqueue({ ...message, id: 'active', deadlineMs: 140 });
    const active = (await q.claim())!;
    expect(active.untilMs).toBe(140);
    time = 140;
    await expect(q.ack(active.token)).rejects.toThrow();
    await q.enqueue({ ...message, id: 'delayed', deadlineMs: 150 });
    const job = (await q.claim())!;
    await q.retry(job.token, 10);
    for (const id of [message.id, 'active', 'delayed']) expect(await q.status(id)).toBe('expired');
    expect(await q.claim()).toBeNull();
  });
  it('bounds concurrent claims, delayed retries and interrupted attempts', async () => {
    const q = await connect();
    await q.enqueue(message);
    await q.enqueue({ ...message, id: 'ready-8', maxAttempts: 1 });
    const first = (await q.claim())!;
    expect(await q.claim()).toBeNull();
    await q.retry(first.token, 20);
    const other = (await q.claim())!;
    expect(other.id).toEqual('ready-8');
    time += 100;
    expect(await q.status('ready-8')).toBe('exhausted');
    const retry = (await q.claim())!;
    await q.retry(retry.token, 10);
    expect(await q.claim()).toBeNull();
    time += 10;
    await q.retry((await q.claim())!.token, 1);
    expect(await q.status(first.id)).toBe('exhausted');
    expect(await q.claim()).toBeNull();
  });
  it('drains accepted work and stops taking claims', async () => {
    const q = await connect();
    await q.enqueue(message);
    const started = gate();
    const done = gate();
    const handler = vi.fn(async () => {
      started.resolve();
      await done.promise;
    });
    const worker = createWorker(q, handler, { retryMs: 10, now });
    const handling = worker.runOne();
    await started.promise;
    let drained = false;
    const stopping = worker.stop().then(() => {
      drained = true;
    });
    expect(await worker.runOne()).toBe(false);
    expect(drained).toBe(false);
    done.resolve();
    expect(await handling).toBe(true);
    await stopping;
    expect(handler.mock.calls.length).toBe(1);
    expect(await q.status(message.id)).toBe('done');
  });
  it('propagates a deadline signal and retries failed work up to the attempt limit', async () => {
    const q = await connect();
    await q.enqueue(message);
    const calls: number[] = [];
    const worker = createWorker(
      q,
      (job, signal) => {
        expect(signal.aborted).toBe(false);
        calls.push(job.attempt);
        return Promise.reject(new Error('delivery failed'));
      },
      { retryMs: 40, now },
    );
    for (let i = 0; i < 3; i++) {
      expect(await worker.runOne()).toBe(true);
      expect(await worker.runOne()).toBe(false);
      time += 40;
    }
    expect(calls).toEqual([1, 2, 3]);
    expect(await q.status(message.id)).toBe('exhausted');
    await worker.stop();
  });
});

it('reopens pending and leased orders on a durable provider and fences stale workers', async () => {
  const path = await durable();
  const writer = await local(path);
  await writer.enqueue(message);
  await writer.enqueue({ ...message, id: 'ready-9' });
  const interrupted = (await writer.claim())!;
  await writer.close();
  await expect(writer.claim()).rejects.toThrow();
  const reader = await local(path);
  expect(await reader.status(message.id)).toBe('leased');
  expect(await reader.status('ready-9')).toBe('pending');
  expect(await reader.claim()).toBeNull();
  time = interrupted.untilMs;
  const current = await reader.claim();
  expect(current?.id).toBe('ready-9');
  await reader.ack(current!.token);
  const resumed = (await reader.claim())!;
  expect(resumed.attempt).toBe(2);
  await expect(reader.ack(interrupted.token)).rejects.toThrow(/stale/i);
  await reader.ack(resumed.token);
  await reader.close();
  const last = await local(path);
  expect(await last.status(message.id)).toBe('done');
  expect(await last.claim()).toBeNull();
});
it('shares the limit between separate connections and refuses inconsistent settings', async () => {
  const path = await durable();
  const one = await local(path),
    two = await local(path);
  await expect(openQueue({ ...config, path, concurrency: 2 })).rejects.toThrow(/settings/);
  await one.enqueue(message);
  await two.enqueue({ ...message, id: 'second' });
  const results = await Promise.all([one.claim(), two.claim()]);
  expect(results.filter(Boolean)).toHaveLength(1);
});
it('rejects invalid options and values without poisoning the queue', async () => {
  for (const changes of [{ concurrency: 0 }, { leaseMs: -1 }, { path: 'local.db' }]) {
    await expect(openQueue({ ...config, ...changes })).rejects.toThrow();
  }
  const q = await openQueue<unknown>(config);
  close.push(() => q.close());
  for (const changes of [
    { id: ' ' },
    { id: 'x'.repeat(201) },
    { payload: undefined },
    { payload: { bad: NaN } },
    { payload: new Date() },
    { payload: 'z'.repeat(65536) },
    { maxAttempts: 0 },
    { deadlineMs: 0 },
  ]) {
    await expect(q.enqueue({ ...message, ...changes })).rejects.toThrow();
  }
  expect(await q.claim()).toBeNull();
  await q.enqueue(message);
  const lease = (await q.claim())!;
  await expect(q.retry(lease.token, -1)).rejects.toThrow();
  await q.ack(lease.token);
});

it('leaves other databases untouched if a queue points at an application file', async () => {
  const path = await durable();
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path);
  db.exec("CREATE TABLE orders(id TEXT); INSERT INTO orders VALUES('existing');");
  db.close();
  await chmod(path, 0o600);
  const before = await readFile(path);
  await expect(local(path)).rejects.toThrow(/dedicated/);
  expect(await readFile(path)).toEqual(before);
});

it('propagates a real expiry signal and fences a handler returning after its deadline', async () => {
  const q = await local();
  await q.enqueue({ ...message, deadlineMs: time + 20 });
  let aborted = false;
  const worker = createWorker(
    q,
    async (job, signal) => {
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
      time = job.untilMs;
      aborted = signal.aborted;
    },
    { now, retryMs: 1 },
  );
  await expect(worker.runOne()).rejects.toThrow(/stale/i);
  expect(aborted).toBe(true);
  expect(await q.status(message.id)).toBe('expired');
  await worker.stop();
});
