import type { JobQueue } from '../../packages/developer-engine/src/backend/queue.js';

export function transform(input: Buffer) {
  const orders = JSON.parse(input.toString('utf8')) as [number, number, number][];
  for (const row of orders) {
    const subtotal = row[1] * row[2];
    row[1] = subtotal;
    row[2] = Math.floor((subtotal * 7 + 50) / 100);
  }
  const body = Buffer.from(JSON.stringify(orders));
  let hash = 0;
  for (const byte of body) hash = (Math.imul(hash, 31) + byte) >>> 0;
  return hash;
}

export const now = () => 1_700_000_000_000;

export async function deliver(q: JobQueue<[number, number]>, i: number) {
  await q.enqueue({
    id: 'order:' + i,
    payload: [125, 2],
    maxAttempts: 3,
    deadlineMs: now() + 60_000,
  });
  const job = await q.claim();
  if (!job) return -1;
  const result = job.payload[0] * job.payload[1];
  await q.ack(job.token);
  return result;
}
