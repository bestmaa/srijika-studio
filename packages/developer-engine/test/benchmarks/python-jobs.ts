import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { openQueue } from '../../src/backend/queue.js';
import type { Exchange } from './python-process.js';

export interface Sample {
  elapsedNs: number;
  samplesNs: number[];
  errors: number;
  skipped: number;
}

export function directResult(input: unknown, count: number): Sample {
  const { elapsedNs, samplesNs, errors } = input as Sample;
  if (
    !Number.isSafeInteger(elapsedNs) ||
    elapsedNs < 1 ||
    !Number.isSafeInteger(errors) ||
    errors < 0 ||
    !Array.isArray(samplesNs) ||
    samplesNs.length + errors > count ||
    !samplesNs.every((n) => Number.isSafeInteger(n) && n >= 1 && n <= elapsedNs)
  ) {
    throw new Error('Invalid direct timing report.');
  }
  return { elapsedNs, samplesNs, errors, skipped: count - samplesNs.length - errors };
}

export async function jobs(
  exchange: Exchange,
  sales: boolean,
  level: number,
  count: number,
): Promise<Sample> {
  const queue = sales
    ? await openQueue<{ morning: number; evening: number }>({ concurrency: level, leaseMs: 30000 })
    : null;
  const samplesNs: number[] = [];
  let errors = 0;
  async function one(i: number) {
    const start = performance.now();
    const id = randomUUID();
    if (queue) {
      await queue.enqueue({
        id: 'receipt:' + i,
        payload: { morning: 3500 + i, evening: 6100 },
        maxAttempts: 3,
        deadlineMs: Date.now() + 60000,
      });
      const lease = await queue.claim();
      if (!lease) throw new Error('Expected a committed job.');
      const reply = await exchange({ version: 1, id, gateway: 'sales', input: lease.payload });
      if (
        !isDeepStrictEqual(reply, {
          version: 1,
          id,
          output: { gross: lease.payload.morning + 6100 },
        })
      )
        throw new Error('Sales worker mismatch.');
      await queue.ack(lease.token);
    } else {
      const reply = await exchange({ id });
      if (!isDeepStrictEqual(reply, { id, output: { hash: 2276800072 } }))
        throw new Error('Transformation mismatch.');
    }
    samplesNs.push(Math.round((performance.now() - start) * 1e6));
  }
  try {
    const started = performance.now();
    await Promise.all(
      Array.from({ length: level }, async (_, lane) => {
        for (let i = lane; i < count; i += level) {
          try {
            await one(i);
          } catch {
            errors++;
            break;
          }
        }
      }),
    );
    const elapsedNs = Math.round((performance.now() - started) * 1e6);
    return { elapsedNs, samplesNs, errors, skipped: count - errors - samplesNs.length };
  } finally {
    await queue?.close();
  }
}
