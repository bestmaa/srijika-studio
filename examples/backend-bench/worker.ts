import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { openQueue } from '../../packages/developer-engine/src/backend/queue.js';
import { measure } from './measure.js';
import { parse } from './batch.js';
import { openQuote } from './quote.js';
import { deliver, transform, now } from './work.js';

const orders = await readFile('orders.json');
const quote = await openQuote();
const open = (concurrency: number) =>
  openQueue<[number, number]>({ concurrency, leaseMs: 30000, now });
await (await open(1)).close();

async function batch(line: string) {
  const spec = parse(line);
  const { kind, concurrency } = spec;
  if (kind === 'json') return measure(spec, () => transform(orders));
  if (kind === 'gateway') return measure(spec, (i) => quote.call(i));
  const queue = await open(concurrency);
  try {
    return await measure(spec, (i) => deliver(queue, i));
  } finally {
    await queue.close();
  }
}

console.log(JSON.stringify({ ready: true }));
for await (const line of createInterface({ input: process.stdin }))
  console.log(JSON.stringify(await batch(line)));
await quote.close();
