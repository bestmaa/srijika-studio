import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { compare, summary, type Report } from '../../scripts/wasm-benchmark/report.mjs';

const directory = resolve('scripts/wasm-benchmark');
const sample = async (name = 'baseline') =>
  JSON.parse(await readFile(join(directory, name + '.json'), 'utf8')) as Report;
const run = (...args: string[]) =>
  promisify(execFile)(process.execPath, [
    '--experimental-strip-types',
    join(directory, 'run.mts'),
    ...args,
  ]);

it('keeps first startup, repeat median, tail and linear growth independent', async () => {
  const report = await sample();
  const result = summary(report);
  expect(result.native.initialBytes).toBeNull();
  expect(result.browser.growthBytes?.median).toBe(65536);
  expect(result.browser.repeats).toBe(20);
  const copy = structuredClone(report);
  copy.browser.samples.forEach((row, i) => {
    row[0] = i === 0 ? 300 : 21 - i;
  });
  expect(summary(copy).browser.startupUs).toEqual({ cold: 300, median: 10.5, p95: 19, max: 300 });
  expect(compare(report, report).status).toEqual('within-tolerance');
  expect(compare(report, await sample('repeat'))).toMatchObject({
    status: 'regression',
    regressions: ['native.startupUs.p95'],
  });
});

it('flags size, initialization, startup, initial memory and growth independently', async () => {
  const report = await sample();
  const larger = structuredClone(report);
  larger.native.artifact.rawBytes++;
  larger.browser.artifact.gzipBytes++;
  for (const row of larger.browser.samples) {
    row[0] += 1000;
    row[1] += 2000;
    row[2] = row[2]! + 65536;
    row[3] = row[3]! + 131072;
  }
  const result = compare(report, larger);
  expect(result.status).toBe('regression');
  if (!('regressions' in result)) throw new Error('Missing comparison.');
  expect(result.regressions).toEqual(
    expect.arrayContaining([
      'native.rawBytes',
      'browser.gzipBytes',
      'browser.initializeUs.median',
      'browser.initializeUs.p95',
      'browser.startupUs.median',
      'browser.initialBytes.median',
      'browser.growthBytes.max',
    ]),
  );
});

it('cannot pass missing runtimes, partial samples, incorrect workloads or unobservable memory', async () => {
  const report = await sample();
  const missing = structuredClone(report);
  missing.browser = { ...missing.browser, status: 'runtime-missing', samples: [] };
  missing.runtime.browser = null;
  expect(summary(missing).browser.initializeUs).toBeNull();
  expect(compare(report, missing).status).toBe('incomplete');
  const partial = structuredClone(report);
  partial.browser.samples[1]![2] = null;
  partial.browser.samples[1]![3] = null;
  expect(summary(partial).browser.growthBytes).toBeNull();
  expect(compare(report, partial).status).toBe('incomplete');
  partial.browser.artifact.rawBytes++;
  expect(compare(report, partial)).toMatchObject({ status: 'regression', incomplete: true });
  const malformed = structuredClone(report);
  malformed.browser.samples[0]![4] = 0;
  expect(() => compare(report, malformed)).toThrow();
  report.native.samples.pop();
  expect(() => summary(report)).toThrow();
});

it('rejects changes in browser, compiler, fixture revision and build settings', async () => {
  const report = await sample();
  for (const patch of [
    { runtime: { ...report.runtime, browser: '2.0.0' } },
    { build: { ...report.build, source: 'a'.repeat(64) } },
    { build: { ...report.build, compiler: 'another-compiler' } },
  ])
    expect(compare(report, { ...report, ...patch }).status).toBe('incompatible');
  const debug = structuredClone(report);
  debug.build.profile = ['debug'];
  expect(() => compare(report, debug)).toThrow();
});

it('inspects unknown bytes statically and refuses changed artifacts before launching a runtime', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fixture-inspection-'));
  try {
    const file = join(root, process.platform === 'win32' ? 'fixture.exe' : 'fixture');
    const unknown = '#!/bin/sh\necho ran > "$0.executed"\n';
    await writeFile(file, unknown, { mode: 0o700 });
    await writeFile(join(root, 'fixture.wasm'), Buffer.from([0, 97, 115, 109]));
    await writeFile(join(root, 'build.json'), JSON.stringify((await sample()).build));
    const inspected = await run('inspect', file);
    expect(JSON.parse(inspected.stdout)).toMatchObject({ rawBytes: Buffer.byteLength(unknown) });
    const reviewed = JSON.parse((await run('review', root)).stdout) as { approval: string };
    const before = await readdir(root);
    expect(before).toHaveLength(3);
    await writeFile(file, unknown + 'exit 0\n');
    await expect(run('measure', root, reviewed.approval)).rejects.toThrow(/Review both/);
    await expect(run('measure', root)).rejects.toThrow(/arguments/);
    await expect(run('summary', file)).rejects.toThrow();
    expect(await readdir(root)).toEqual(before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
