import { hrtime } from 'node:process';

import type { Batch } from './batch.js';

export async function measure(
  { count, concurrency }: Batch,
  work: (i: number) => number | Promise<number>,
) {
  const samplesNs = new Array<number>(count);
  const results = new Array<number>(count);
  const start = hrtime.bigint();
  for (let i = 0; i < count; i += concurrency) {
    const wave = hrtime.bigint();
    const length = Math.min(count - i, concurrency);
    await Promise.all(
      Array.from({ length }, async (_, k) => {
        try {
          const value = work(i + k);
          results[i + k] = typeof value === 'number' ? value : await value;
        } catch {
          results[i + k] = -1;
        }
        samplesNs[i + k] = Number(hrtime.bigint() - wave);
      }),
    );
  }
  const elapsedNs = Number(hrtime.bigint() - start);
  const errors = results.filter((n) => n < 0).length;
  return { elapsedNs, samplesNs, results, errors };
}
