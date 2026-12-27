import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { inspectPerformance } from '../src/performance-cli';
import { parsePerformanceReport, performanceSummary } from '../src/performance-report';

const group = {
  operation: 'checkout',
  phase: 'cold',
  count: 1,
  medianMs: 3,
  p95Ms: null,
  failed: 0,
};
const finding = {
  operation: 'checkout',
  phase: 'cold',
  count: 1,
  code: 'repeat-api',
  message: 'Review repeated calls.',
};
const report = {
  version: 1,
  target: 'typescript',
  groups: [group],
  findings: [finding],
  passed: false,
};
const parse = (value: unknown) => parsePerformanceReport(JSON.stringify(value));

it('keeps cold and warm samples separate and makes unavailable timing explicit', () => {
  const result = parse({
    ...report,
    groups: [group, { ...group, phase: 'warm', count: 30, p95Ms: 6.5 }],
  });
  const summary = performanceSummary(result, 'Store').join('\n');
  expect(summary).toContain('checkout [cold]');
  expect(summary).toContain('p95 needs 20 samples');
  expect(summary).toContain('checkout [warm]');
  expect(summary).toContain('p95 6.5 ms');
  const large = parse({ ...report, groups: Array.from({ length: 13 }, () => group) });
  expect(performanceSummary(large, 'Store')).toHaveLength(14);
});

it('rejects malformed, contradictory and unsupported reports without exposing raw output', () => {
  expect(() => parsePerformanceReport('private detail')).toThrow(/valid performance report/);
  expect(() => parse({ ...report, version: 2 })).toThrow(/Unsupported/);
  for (const patch of [
    { passed: true },
    { target: 'app\npath' },
    { findings: null },
    { groups: [] },
    ...[{ count: -1 }, { medianMs: null }, { p95Ms: '3' }, { phase: 'both' }, { failed: 2 }].map(
      (values) => ({ groups: [{ ...group, ...values }] }),
    ),
    ...[
      { count: 0 },
      { message: 'first\nsecond' },
      { file: 'file.ts', line: 0 },
      { line: 1 },
      ...['../outside.ts', '/etc/file', 'C:/root.ts', 'src\\part.ts', 'file://root.ts'].map(
        (file) => ({ file, line: 1 }),
      ),
    ].map((values) => ({ findings: [{ ...finding, ...values }] })),
  ])
    expect(() => parse({ ...report, ...patch })).toThrow(/valid performance report/);
});

it('runs a fixed argument vector without forwarding unrelated environment or failure details', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'performance test & ')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const cli = join(root, 'test cli.mjs');
  const signal = new AbortController().signal;
  const argv = ['performance', 'inspect', 'srijika.trace.json', '--project', root, '--json'];
  await writeFile(
    cli,
    [
      "import assert from 'node:assert/strict';",
      'assert.deepEqual(process.argv.slice(2),' + JSON.stringify(argv) + ');',
      'assert.equal(process.cwd(),' + JSON.stringify(root) + ');',
      'assert.equal(process.env.NODE_OPTIONS, undefined);',
      'console.log(' + JSON.stringify(JSON.stringify(report)) + ');',
    ].join('\n'),
  );
  expect(await inspectPerformance(root, cli, signal)).toEqual(report);
  await writeFile(cli, "console.error('private detail');process.exit(1);");
  await expect(inspectPerformance(root, cli, signal)).rejects.toThrow(
    /^Inspection failed\.(?!.*private detail)/,
  );
  for (const path of ['', 'local.mjs', join(root, 'test.cmd')])
    await expect(inspectPerformance(root, path, signal)).rejects.toThrow(/User Settings/);
});
