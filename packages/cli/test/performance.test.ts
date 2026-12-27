import { createServer } from 'node:http';
import { mkdtemp, readFile, realpath, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { runSrijikaCli } from '../src/cli.js';
import { analyze, budget } from '../src/performance/report.js';
import { trace } from '../src/performance/schema.js';
import { capture } from '../src/performance/measure.js';

const warm = { operation: 'orders.list', phase: 'warm', durationMs: 30 };
const cold = { ...warm, phase: 'cold', durationMs: 140 };
const file = { version: 1, target: 'go', samples: [cold, warm] };
const api = { kind: 'api', name: 'items', durationMs: 7, startMs: 0, independent: true };
const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function project() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'performance-')));
  roots.push(root);
  await writeFile(join(root, 'srijika.trace.json'), JSON.stringify(file));
  return root;
}

it('groups cold and warm reads by target and reports p95 only with sufficient samples', () => {
  for (const target of ['go', 'rust', 'python', 'typescript', 'browser', 'custom']) {
    const data = trace({
      ...file,
      target,
      samples: [cold, ...Array.from({ length: 20 }, (_, i) => ({ ...warm, durationMs: i + 1 }))],
    });
    const report = analyze(data);
    expect(report.target).toBe(target);
    expect(report.groups).toMatchObject([
      { count: 1, medianMs: 140, p95Ms: null },
      { count: 20, medianMs: 10.5, p95Ms: 19 },
    ]);
    expect(report.passed).toBe(true);
  }
});

it('requires positive evidence before recommending an index or parallel work', () => {
  const scan = {
    kind: 'query',
    name: 'orders',
    startMs: 0,
    durationMs: 25,
    rowsRead: 510,
    rowsReturned: 3,
    indexed: false,
  };
  const input = {
    ...warm,
    file: 'src/orders.ts',
    line: 8,
    calls: [api, { ...api, startMs: 8 }, scan, scan],
  };
  const report = analyze(trace({ ...file, samples: [input, input] }));
  expect(report.findings.map((f) => f.code).sort()).toEqual([
    'index-review',
    'repeat-api',
    'repeat-query',
    'serial-reads',
    'slow-query',
  ]);
  for (const f of report.findings)
    expect(f).toMatchObject({ count: 2, file: 'src/orders.ts', line: 8 });
  const parallel = {
    ...warm,
    calls: [api, { ...api, name: 'other', startMs: 1 }, { ...scan, durationMs: 10, indexed: true }],
  };
  expect(analyze(trace({ ...file, samples: [parallel] })).findings).toEqual([]);
});

it('rejects missing evidence, failures and baseline regressions instead of silently succeeding', () => {
  const changes = trace({ ...file, samples: [{ ...warm, durationMs: 34, failed: true }] });
  const limits = budget({
    version: 1,
    warm: { maxBytes: 100, maxCalls: 2, medianMs: 32, p95Ms: 70, minSamples: 2 },
    cold: { maxCalls: 2 },
  });
  const report = analyze(changes, limits, trace(file));
  expect(report.findings.map((f) => f.code)).toEqual(
    expect.arrayContaining([
      'baseline-unreliable',
      'p95-samples',
      'calls-missing',
      'bytes-missing',
      'request-failed',
      'operation-missing',
      'phase-missing',
      'insufficient-samples',
    ]),
  );
  expect(report.findings.map((f) => f.code)).not.toContain('median-budget');
  expect(
    analyze(trace(file), { version: 1, warm: { medianMs: 20 } }).findings.map((f) => f.code),
  ).toEqual(['median-budget']);
  expect(() => analyze(changes, limits, trace({ ...file, target: 'rust' }))).toThrow(
    /baseline target/,
  );
  expect(
    analyze(trace(file), budget({ version: 1, warm: { maxRegressionPercent: 20 } })).passed,
  ).toBe(false);
  expect(analyze(trace(file), { version: 1 }, trace(file)).passed).toBe(true);
});

it('refuses unrecognized and sensitive fields without echoing the input', () => {
  for (const invalid of [
    { ...warm, token: 'private' },
    { ...warm, line: 1, file: '../private' },
    { ...warm, operation: '/private?name=user' },
    { ...warm, calls: [{ ...api, sql: 'private' }] },
    { ...warm, durationMs: Infinity },
    { ...warm, bytes: -2 },
    { ...warm, calls: Array(129).fill(api) },
  ]) {
    expect(() => trace({ ...file, samples: [invalid] })).toThrow(
      /^Invalid performance [^:]+\. See the performance guide\.$/,
    );
  }
  expect(() => trace({ ...file, samples: [] })).toThrow();
  for (const bad of [
    {},
    { version: 1 },
    { version: 1, cold: {} },
    { version: 1, warm: { medianMs: -1 } },
    { version: 1, warm: { unknown: 1 } },
  ])
    expect(() => budget(bad)).toThrow();
});

it('reads project defaults, gates strict checks and keeps fix previews read only', async () => {
  const root = await project();
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const run = (...args: string[]) =>
    runSrijikaCli(['performance', ...args, '--project', root, '--json']);
  expect(await run('inspect')).toBe(0);
  await writeFile(
    join(root, 'srijika.performance.json'),
    JSON.stringify({ version: 1, warm: { medianMs: 20 } }),
  );
  expect(await run('check')).toBe(0);
  expect(await run('check', '--strict')).toBe(1);
  expect(await run('benchmark', '--baseline', 'srijika.trace.json', '--strict')).toBe(1);
  expect(await run('fix', '--preview', 'srijika.trace.json')).toBe(0);
  expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toMatchObject({
    preview: true,
    writes: 0,
    passed: false,
  });
  expect(await readFile(join(root, 'srijika.trace.json'), 'utf8')).toBe(JSON.stringify(file));
  expect((await readdir(root)).sort()).toEqual(['srijika.performance.json', 'srijika.trace.json']);
  await expect(run('fix')).rejects.toThrow(/preview/);
  await expect(run('inspect', '../outside.json')).rejects.toThrow();
  await expect(run('check', '--strict', '--strict')).rejects.toThrow();
  await expect(run('inspect', '--url', 'http://invalid')).rejects.toThrow();
});

it('measures bounded anonymous loopback GETs without following redirects or saving bodies', async () => {
  const paths: string[] = [];
  const server = createServer((req, res) => {
    paths.push(req.url ?? '');
    if (req.url === '/move') res.writeHead(302, { location: '/private' });
    res.end('secret');
  });
  try {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const location = server.address();
    if (!location || typeof location === 'string') throw Error('missing socket');
    const base = 'http://127.0.0.1:' + location.port;
    const results = await capture(base + '/data', '2');
    expect(results.samples).toMatchObject([
      { phase: 'cold', bytes: 6 },
      { phase: 'warm', bytes: 6 },
    ]);
    expect(JSON.stringify(results)).not.toContain('secret');
    expect((await capture(base + '/move', '1')).samples[0]?.failed).toBe(true);
    expect(paths).toEqual(['/data', '/data', '/move']);
    for (const url of ['http://example.org', base + '/user?key=x', base + '@example.org'])
      await expect(capture(url, '1')).rejects.toThrow();
    await expect(capture(base, '51')).rejects.toThrow();
  } finally {
    server.close();
  }
});

it('rejects impossible call intervals and compares decimal limits without rounding artifacts', () => {
  expect(() =>
    trace({ ...file, samples: [{ ...warm, calls: [{ ...api, startMs: 28 }] }] }),
  ).toThrow(/outside sample/);
  const timed = (...values: number[]) =>
    trace({ ...file, samples: values.map((durationMs) => ({ ...warm, durationMs })) });
  expect(analyze(timed(0.1, 0.2), { version: 1, warm: { medianMs: 0.15 } }).passed).toBe(true);
  expect(analyze(timed(11), { version: 1 }, timed(10)).passed).toBe(true);
  expect(analyze(timed(11.1), { version: 1 }, timed(10)).findings.map((f) => f.code)).toEqual([
    'regression',
  ]);
  expect(
    analyze(timed(12), { version: 1, warm: { minSamples: 2 } }, timed(10)).findings.map(
      (f) => f.code,
    ),
  ).not.toContain('regression');
  const codes = analyze(
    timed(12),
    { version: 1, warm: { maxRegressionPercent: 10 } },
    trace({ ...file, samples: [cold] }),
  ).findings.map((f) => f.code);
  expect(codes).toEqual(['baseline-missing', 'operation-missing']);
});

it('does not treat empty flags as omitted inputs or accept unusable editor positions', async () => {
  for (const key of ['--url', '--operation', '--baseline', '--budget', '--project', '--runs']) {
    await expect(runSrijikaCli(['performance', 'benchmark', key, '  '])).rejects.toThrow(/blank/);
  }
  expect(() =>
    trace({ ...file, samples: [{ ...warm, file: 'src/a.ts', line: 2147483648 }] }),
  ).toThrow(/location/);
});
