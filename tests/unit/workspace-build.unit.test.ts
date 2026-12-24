import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import {
  planWorkspaceBuild,
  runWorkspaceBuild,
  type WorkspaceBuildTarget,
} from '../../packages/developer-engine/src';
import { changes, writeBuildFile, writeBuildFixture } from '../fixtures/mixed-build';

let base: string;
let root: string;
beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'mixed-build-plan-')));
  root = join(base, 'workspace');
  await writeBuildFixture(root);
});
afterEach(() => rm(base, { recursive: true, force: true }));

const ids = (targets: readonly WorkspaceBuildTarget[]) => targets.map(({ id }) => id).sort();
const allIds = ['api', 'contract', 'web'];
const outputs = async (directory: string, targets: readonly WorkspaceBuildTarget[]) =>
  Object.fromEntries(
    await Promise.all(
      targets.map(
        async (target) =>
          [
            target.id,
            await readFile(
              join(
                directory,
                target.output?.root ?? join(target.root, 'dist'),
                target.output?.files[0] ?? 'artifact.txt',
              ),
              'utf8',
            ),
          ] as const,
      ),
    ),
  );

it('plans exact UI, server, shared-contract and public API dependencies and widens unknown inputs', async () => {
  for (const [file, expected, fallback] of [
    [changes.ui, ['web'], false],
    [changes.server, ['api'], false],
    [changes.shared, ['contract', 'web'], false],
    [changes.publicApi, ['api', 'web'], false],
    [changes.lock, allIds, true],
    [changes.unknown, allIds, true],
  ] as const) {
    const plan = await planWorkspaceBuild(root, { changed: [file] });
    expect(ids(plan.targets), file).toEqual(expected);
    expect(plan.fallback).toBe(fallback);
    expect(plan.targets.every(({ reasons }) => reasons.length > 0)).toBe(true);
  }
  const full = await planWorkspaceBuild(root, { full: true });
  expect(ids(full.targets)).toEqual(allIds);
  expect(full.targets.map(({ id }) => id).indexOf('contract')).toBeLessThan(
    full.targets.map(({ id }) => id).indexOf('web'),
  );
  const web = full.targets.find(({ id }) => id === 'web')!;
  expect(web.dependencies).toEqual(['api', 'contract']);
  await expect(readFile(join(root, 'apps/web/dist/artifact.txt'))).rejects.toThrow(/ENOENT/);
});

it('rejects stale plans, applies the CLI preview only on request and keeps JSON separate from scripts', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  try {
    const args = ['workspace', 'build', root, '--changed', changes.server, '--json'];
    expect(await runSrijikaCli(args)).toBe(0);
    const preview = JSON.parse(String(log.mock.lastCall?.[0])) as Awaited<
      ReturnType<typeof planWorkspaceBuild>
    >;
    const target = preview.targets[0]!;
    expect(target.output?.files).toEqual(['openapi.json']);
    await expect(readFile(join(root, target.output!.root, 'openapi.json'))).rejects.toThrow(
      /ENOENT/,
    );
    await writeBuildFile(
      root,
      changes.server,
      'export const scale = (value: number) => value * 2;\n',
    );
    await expect(runSrijikaCli([...args, '--apply', preview.planId])).rejects.toThrow(/changed/);
    const latest = await planWorkspaceBuild(root, { changed: [changes.server] });
    expect(await runSrijikaCli([...args, '--apply', latest.planId])).toBe(0);
    expect(JSON.parse(String(log.mock.lastCall?.[0]))).toMatchObject({
      passed: true,
      results: [{ id: 'api', status: 'built' }],
    });
  } finally {
    log.mockRestore();
  }
});

it('preserves hand edits and rejects changing inputs before publishing a restored result', async () => {
  const selected = { changed: [changes.server] };
  const plan = await planWorkspaceBuild(root, selected);
  const request = { ...selected, planId: plan.planId };
  const output = plan.targets[0]!.output!;
  const first = await runWorkspaceBuild(root, request);
  expect(first.passed).toBe(true);
  const content = await readFile(join(root, output.root, output.files[0]!), 'utf8');
  expect(
    await runWorkspaceBuild(root, request, {
      async build(context) {
        await context.restore(content);
        return 'restored';
      },
    }),
  ).toMatchObject({ passed: true, results: [{ id: 'api', status: 'restored' }] });
  await writeBuildFile(root, output.root + '/openapi.json', 'hand-edited\n');
  expect(
    await runWorkspaceBuild(root, request, {
      async build(context) {
        await context.restore(content);
        return 'restored';
      },
    }),
  ).toMatchObject({ passed: false, results: [{ id: 'api', status: 'failed' }] });
  expect(await readFile(join(root, output.root, 'openapi.json'), 'utf8')).toBe('hand-edited\n');
  const before = await planWorkspaceBuild(root, selected);
  expect(
    await runWorkspaceBuild(
      root,
      { ...selected, planId: before.planId },
      {
        async build(context) {
          await writeBuildFile(root, changes.server, 'export const scale = () => 3;\n');
          await context.restore(content);
          return 'restored';
        },
      },
    ),
  ).toMatchObject({ passed: false, results: [{ id: 'api', status: 'failed' }] });
  expect(await readFile(join(root, output.root, 'openapi.json'), 'utf8')).toBe('hand-edited\n');
}, 20_000);

it('respects project and nested disclosure policies in build previews and execution', async () => {
  await writeBuildFile(
    root,
    'apps/web/srijika.disclosure.json',
    JSON.stringify({ version: 1, excludePaths: ['src/features/home'] }),
  );
  const filtered = await planWorkspaceBuild(root, { changed: [changes.ui] });
  expect(filtered.fallback).toBe(true);
  expect(JSON.stringify(filtered)).not.toContain(changes.ui);
  await writeBuildFile(
    root,
    'srijika.disclosure.json',
    JSON.stringify({ version: 1, excludePaths: ['apps/web'] }),
  );
  const hidden = await planWorkspaceBuild(root, { full: true });
  expect(JSON.stringify(hidden)).not.toContain('apps/web');
  expect(hidden.withheldTargets).toBe(1);
  await expect(runWorkspaceBuild(root, { full: true, planId: hidden.planId })).rejects.toThrow(
    /withheld/,
  );
});

it('produces the same complete outputs as clean full verification over repeated edits', async () => {
  const full = { full: true };
  const initial = await planWorkspaceBuild(root, full);
  expect((await runWorkspaceBuild(root, { ...full, planId: initial.planId })).passed).toBe(true);
  let current = await outputs(root, initial.targets);
  const edits = [
    [changes.ui, { title: 'Updated' }, 1],
    [changes.server, { multiplier: 5 }, 1],
    [changes.shared, { contract: 'second' }, 2],
    [changes.lock, { lock: 2 }, 3],
    [changes.unknown, {}, 3],
  ] as const;
  let state = {};
  const measurements = [];
  for (const [index, [file, update, rebuilt]] of edits.entries()) {
    state = { ...state, ...update };
    await writeBuildFixture(root, state);
    const clean = join(base, 'clean-' + index);
    await writeBuildFixture(clean, state);
    const selected = { changed: [file] };
    const first = performance.now();
    const incremental = await planWorkspaceBuild(root, selected);
    const result = await runWorkspaceBuild(root, { ...selected, planId: incremental.planId });
    const affectedMs = performance.now() - first;
    expect(result.passed, JSON.stringify(result)).toBe(true);
    expect(result.results.filter(({ status }) => status === 'built')).toHaveLength(rebuilt);
    current = { ...current, ...(await outputs(root, incremental.targets)) };
    const start = performance.now();
    const complete = await planWorkspaceBuild(clean, full);
    const cleanResult = await runWorkspaceBuild(clean, { ...full, planId: complete.planId });
    const cleanMs = performance.now() - start;
    expect(cleanResult.passed, JSON.stringify(cleanResult)).toBe(true);
    expect(complete.targets).toHaveLength(3);
    expect(current, file).toEqual(await outputs(clean, complete.targets));
    for (const target of incremental.targets) {
      expect(target.inputRevision).toBe(
        complete.targets.find(({ id }) => id === target.id)?.inputRevision,
      );
    }
    measurements.push({ file, rebuilt, affectedMs, cleanMs });
  }
  if (process.env['SRIJIKA_BUILD_BENCHMARK'] === '1') console.log(JSON.stringify(measurements));
}, 90_000);
