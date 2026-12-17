import { readFile } from 'node:fs/promises';
import { it, expect, vi, afterEach } from 'vitest';
import { checkAccess, checkOrigin, crud } from './benchmarks/http.js';
import { mismatches, plan } from './benchmarks/measure.js';
import { report, summarize, type Trial } from './benchmarks/stats.js';

const telemetry = {
  valid: true,
  issues: [],
  elapsedMs: 1000,
  cpuMs: 500,
  cpuPercent: 50,
  peakRssBytes: 1048576,
  processSamples: 93,
  tickHz: 100,
  sampleIntervalMs: 10 as const,
  db: null,
};
const trial: Trial = {
  target: 'rust',
  repeat: 1,
  kind: 'json',
  concurrency: 1,
  count: 100,
  errors: 0,
  skipped: 0,
  samplesNs: Array.from({ length: 100 }, (_, i) => (100 - i) * 100_000),
  elapsedNs: 1_000_000_000,
  telemetry,
};

it('uses nearest ranks and successful throughput without losing original sample order', () => {
  expect(summarize(trial, 8)).toMatchObject({
    valid: true,
    medianMs: 5,
    p95Ms: 9.5,
    p99Ms: 9.9,
    perSecond: 100,
    peakMiB: 1,
    flags: '',
  });
  expect(trial.samplesNs[0]).toBe(10_000_000);
  const slow = { ...trial, concurrency: 4, samplesNs: trial.samplesNs.map((v) => v * 2) };
  expect(report([trial, slow], 8).csv).toContain('saturation');
  expect(report([trial, { ...slow, repeat: 2 }], 8).csv).not.toContain('saturation');
  expect(report([trial, { ...slow, target: 'go' }], 8).csv).not.toContain('saturation');
  expect(report([trial, { ...slow, elapsedNs: 800_000_000 }], 8).csv).not.toContain('saturation');
});

it('distinguishes database pressure from failed or noncomparable measurements', () => {
  const db = {
    samples: 3,
    peakConnections: 8,
    peakActive: 6,
    peakWaiting: 2,
    waitMs: 400,
    waitByTypeMs: { Lock: 400 },
  };
  const hit = { ...trial, kind: 'crud' as const, telemetry: { ...telemetry, db } };
  expect(summarize(hit, 8)).toMatchObject({
    valid: true,
    flags: 'full-pool|check-db',
    dbWaitMs: 400,
  });
  expect(summarize(hit, 7).valid).toBe(false);
  expect(summarize({ ...hit, telemetry }, 8).valid).toBe(false);
  expect(summarize({ ...hit, kind: 'queue' }, 8).valid).toBe(false);
  expect(summarize({ ...trial, kind: 'queue' }, 8).flags).toBe('provider-specific');
  expect(report([], 8).valid).toBe(false);
  for (const invalid of [
    { count: 99 },
    { errors: 1 },
    { skipped: 1 },
    { elapsedNs: 0 },
    { elapsedNs: 1 },
    { telemetry: { ...telemetry, valid: false } },
  ]) {
    expect(report([{ ...trial, ...invalid }], 8).valid).toBe(false);
  }
});

it('starts each target first once and rejects plausible but incorrect results', () => {
  expect(new Set(plan.order.map((order) => order[0])).size).toBe(3);
  expect(
    mismatches('queue', { results: [250, 249, -1], errors: 1, samplesNs: [1, 2, 3], elapsedNs: 6 }),
  ).toBe(2);
});

const origin = 'http://127.0.0.1:8080';
const access = { token: 'writer', readerToken: 'reader' };
afterEach(() => {
  vi.unstubAllGlobals();
});

it('accepts only a bare loopback origin before sending credentials', () => {
  expect(checkOrigin(origin)).toBe(origin);
  for (const url of [
    undefined,
    origin + '/api',
    origin + '@example.com',
    'http://localhost:8080',
    'http://127.0.0.1:65536',
    'https://127.0.0.1:443',
  ]) {
    expect(() => checkOrigin(url)).toThrow();
  }
});

it('does not mistake a successful status or a skipped request for a valid sample', async () => {
  const fetch = vi.fn(() =>
    Promise.resolve(
      Response.json({ data: { id: '00000000-0000-0000-0000-000000000000' } }, { status: 201 }),
    ),
  );
  vi.stubGlobal('fetch', fetch);
  const failure = await crud(origin, access, 4, 32);
  expect(failure).toMatchObject({ errors: 4, skipped: 124, samplesNs: [] });
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(summarize({ ...trial, ...failure, count: 128 }, 8)).toMatchObject({
    errorPercent: 100,
    valid: false,
  });
  await expect(checkAccess(origin, access)).rejects.toThrow('Unexpected response');
});

it('reproduces every published row from the recorded timings', async () => {
  const read = (file: string) =>
    readFile(new URL('../../../examples/backend-bench/results/' + file, import.meta.url), 'utf8');
  const [meta, raw, csv] = await Promise.all(
    ['metadata.json', 'trials.jsonl', 'summary.csv'].map(read),
  );
  if (!meta || !raw || !csv) throw new Error('Incomplete benchmark publication.');
  const data = JSON.parse(meta) as {
    valid: boolean;
    plan: typeof plan;
    poolLimit: number;
    cold: unknown[];
  };
  expect(data).toMatchObject({ valid: true, plan, poolLimit: 8 });
  expect(data.cold).toHaveLength(9);
  const trials = raw
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Trial);
  const keys = new Set(trials.map((t) => [t.target, t.repeat, t.kind, t.concurrency].join('/')));
  expect(keys.size).toBe(108);
  expect(trials).toHaveLength(108);
  const result = report(trials, data.poolLimit);
  expect(result.valid).toBe(true);
  expect(result.csv).toBe(csv.replaceAll('\r\n', '\n'));
});
