import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { parse } from '../../../../examples/backend-bench/batch.js';
import { measure } from '../../../../examples/backend-bench/measure.js';
import { transform } from '../../../../examples/backend-bench/work.js';
import { expected } from './isolated.js';
import { quoteService } from './isolated-quote.js';

it('keeps benchmark worker sources within 28 nonblank lines', async () => {
  const root = fileURLToPath(new URL('../../../../examples/backend-bench/', import.meta.url));
  const folders = ['', 'cmd', 'src', 'src/task'];
  const paths = await Promise.all(
    folders.map(async (dir) => {
      const entries = await readdir(join(root, dir));
      return entries.filter((name) => /\.(?:ts|rs|go)$/u.test(name)).map((name) => join(dir, name));
    }),
  );
  expect(paths.every((files) => files.length > 0)).toBe(true);
  await Promise.all(
    paths.flat().map(async (path) => {
      const text = await readFile(join(root, path), 'utf8');
      expect(text.split('\n').filter((line) => line.trim()).length, path).toBeLessThanOrEqual(28);
    }),
  );
});

it('checks the order transformation against independently rounded subtotals and tax', () => {
  const lines = Array.from(
    { length: 4096 },
    (_, n) => [n + 1, 1 + (n % 13), 75 + ((n * 17) % 2500)] as const,
  );
  const input = Buffer.from(JSON.stringify(lines));
  const output = Buffer.from(
    JSON.stringify(
      lines.map(([id, units, cents]) => {
        const total = units * cents;
        return [id, total, Math.round((total * 7) / 100)];
      }),
    ),
  );
  expect(input.length).toBe(55940);
  expect(output.length).toBe(66207);
  const checksum = output.reduce((value, b) => (value * 31 + b) % 2 ** 32, 0);
  expect(transform(input)).toBe(checksum);
  expect(expected('json', 0)).toBe(checksum);
});

it('includes acknowledgement, partial waves and failed jobs without retries', async () => {
  let release!: () => void;
  const acknowledged = new Promise<void>((resolve) => {
    release = resolve;
  });
  const submitted: number[] = [];
  const pending = measure({ kind: 'queue', concurrency: 2, count: 3 }, async (i) => {
    submitted.push(i);
    if (i === 0) await acknowledged;
    if (i === 1) throw new Error('Operation failed.');
    return 125 * 2;
  });
  await Promise.resolve();
  expect(submitted).toEqual([0, 1]);
  release();
  const report = await pending;
  expect(report.errors).toBe(1);
  expect(submitted).toEqual([0, 1, 2]);
  expect(report.results).toEqual([expected('queue', 0), -1, expected('queue', 2)]);
  expect(report.samplesNs).toHaveLength(3);
  expect(report.samplesNs.every((n) => n > 0 && n <= report.elapsedNs)).toBe(true);
});

it('enforces a common queue and gateway capacity', () => {
  const spec = { kind: 'queue', count: 1024, concurrency: 16 };
  expect(parse(JSON.stringify(spec))).toEqual(spec);
  for (const invalid of [
    { count: 1025 },
    { kind: 'gateway', concurrency: 17 },
    { count: 1.5 },
    { count: 0 },
  ]) {
    expect(() => parse(JSON.stringify({ ...spec, ...invalid }))).toThrow('Invalid batch.');
  }
});

it('validates a local gateway frame and closes each transport', async () => {
  const service = await quoteService();
  try {
    const id = randomUUID();
    const input = { version: 1, id, gateway: 'shipping', input: { grams: 349 } };
    const send = (body: unknown) =>
      fetch('http://127.0.0.1:' + service.port + '/quote', {
        method: 'POST',
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(3000),
      });
    const reply = await send(input);
    expect(reply.headers.get('connection')).toBe('close');
    expect(await reply.json()).toEqual({
      version: 1,
      id,
      output: { cents: expected('gateway', 249) },
    });
    const invalid = await send({ ...input, version: 2 });
    expect(invalid.status).toBe(400);
    await invalid.arrayBuffer();
  } finally {
    await service.close();
  }
});
