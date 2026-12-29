import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, onTestFinished, vi } from 'vitest';
import {
  inspectBrowserProject,
  checkProductRules,
  planProductBlueprint,
} from '@srijika/developer-engine';
import { writeBrowserBlueprint } from '../src/blueprint-browser/index.js';
import { runSrijikaCli } from '../src/cli.js';

async function setup() {
  const parent = await mkdtemp(join(tmpdir(), 'game-batch-'));
  const root = join(parent, 'island');
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(async () => {
    vi.restoreAllMocks();
    await rm(parent, { recursive: true, force: true });
  });
  await writeBrowserBlueprint(
    root,
    'island',
    planProductBlueprint({ version: 1, id: 'game', engine: 'vanilla' }),
  );
  async function run(...args: string[]) {
    log.mockClear();
    const status = await runSrijikaCli([...args, '--project', root, '--json']);
    const report = JSON.parse(String(log.mock.lastCall?.[0])) as {
      planId: string;
      tests: string[];
      ok: boolean;
      levels: { id: string; status?: string }[];
    };
    return { status, ...report };
  }
  const read = (path: string) => readFile(join(root, path), 'utf8');
  return { root, read, run };
}

it('previews, applies, solves and restores a registered multi-page batch', async () => {
  const { root, read, run } = await setup();
  const original = await read('public/levels.json');
  const config = await read('public/src/features/trail/behaviors.js');
  const args = ['game', 'generate', 'dawn', '--count', '14', '--seed', 'tide'];
  const plan = await run(...args);
  expect(plan).toMatchObject({
    previous: 'summit',
    next: 'dawn-1',
    applied: false,
    verified: true,
  });
  expect(plan.tests).toContain('tests/dawn-14.test.mjs');
  expect(await read('public/levels.json')).toBe(original);
  expect(await run(...args, '--apply', plan.planId)).toMatchObject({ applied: true });
  expect((await inspectBrowserProject(root)).diagnostics).toEqual([]);
  expect((await checkProductRules(root)).ok).toBe(true);
  const solved = await run('game', 'check', '--algorithm', 'bfs');
  expect(solved.ok).toBe(true);
  expect(solved.levels).toHaveLength(16);
  expect((await run('game', 'check', '--max-states', '1')).status).toBe(1);
  const undo = await run('game', 'undo');
  await run('game', 'undo', '--apply', undo.planId);
  expect(await read('public/levels.json')).toBe(original);
  expect(await read('public/src/features/trail/behaviors.js')).toBe(config);
  expect(await readdir(join(root, 'tests'))).not.toContain('dawn-14.test.mjs');
  expect((await inspectBrowserProject(root)).diagnostics).toEqual([]);
}, 30000);

it('keeps local files and rejects stale approvals, duplicate IDs and unsafe paths', async () => {
  const { root, run, read } = await setup();
  const args = ['add', 'level', 'orchard'];
  const plan = await run(...args);
  await expect(run('add', 'level', '../escape')).rejects.toThrow();
  await expect(run('add', 'level', 'harbor')).rejects.toThrow();
  await expect(run(...args, '--seed', 'other', '--apply', plan.planId)).rejects.toThrow(/stale/);
  const local = 'public/assets/orchard.json';
  await writeFile(join(root, local), '{}');
  await expect(run(...args, '--apply', plan.planId)).rejects.toThrow(/conflict/);
  expect(await read(local)).toBe('{}');
  await rm(join(root, local));
  await run(...args, '--apply', plan.planId);
  const undo = await run('game', 'undo');
  await writeFile(join(root, local), '{"edited":true}');
  await expect(run('game', 'undo', '--apply', undo.planId)).rejects.toThrow(/conflict/);
  expect(await read(local)).toBe('{"edited":true}');
  expect(await read('public/levels.json')).toContain('orchard');
}, 20000);

it('allows a custom registry with layout-only and limits undo to the last review', async () => {
  const { root, run, read } = await setup();
  const file = 'public/src/features/trail/behaviors.js';
  const custom = (await read(file)) + '\n';
  await writeFile(join(root, file), custom);
  await expect(run('add', 'level', 'cherry')).rejects.toThrow(/conflict/);
  for (const id of ['mint', 'cherry']) {
    const args = ['add', 'level', id, '--layout-only'];
    const plan = await run(...args);
    await run(...args, '--apply', plan.planId);
  }
  const drop = await run('game', 'undo');
  await run('game', 'undo', '--apply', drop.planId);
  expect(await read(file)).toBe(custom);
  expect(await read('public/levels.json')).toContain('mint');
  expect(await read('public/levels.json')).not.toContain('cherry');
  await expect(run('game', 'undo')).rejects.toThrow(/No previous/);
}, 20000);

it('checks an existing grid-v1 campaign with a legacy asset name without rewriting it', async () => {
  const { root, run, read } = await setup();
  const source = JSON.stringify([
    {
      id: 'first',
      start: 0,
      goal: 14,
      lights: [5],
      walls: [],
      next: null,
      assets: ['assets/palette.json'],
    },
  ]);
  await writeFile(
    join(root, 'srijika.browser.json'),
    JSON.stringify({ version: 1, levels: 'grid-v1' }),
  );
  await writeFile(join(root, 'public/assets/palette.json'), '{}');
  await writeFile(join(root, 'public/levels.json'), source);
  expect(await run('game', 'check')).toMatchObject({
    ok: true,
    levels: [{ id: 'first', status: 'solved' }],
  });
  expect(await read('public/levels.json')).toBe(source);
});
