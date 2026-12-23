import { link, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import { type AffectedTestPlan, planAffectedTests } from '../../packages/developer-engine/src';
import {
  sourceAt,
  type BackendImpactGraph,
} from '../../packages/developer-engine/src/backend/impact';

let root: string;
const save = (file: string, source: string) => writeFile(join(root, file), source);
const passing = "import test from 'node:test'; test('view', () => {});";
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'affected-tests-')));
  await save('srijika.config.json', '{"sourceOfTruth":"tsx","entry":"src/Menu.ui.tsx"}');
  await mkdir(join(root, 'src/shared'), { recursive: true });
  await save('src/shared/menu.mjs', 'export const menu = 3;');
  await save('src/view.mjs', "import './shared/menu.mjs';");
  await save('src/view.test.mjs', "import './view.mjs';" + passing);
  await save(
    'src/unrelated.test.mjs',
    "import test from 'node:test'; test('fails', () => { throw new Error('failed'); });",
  );
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function invoke(...args: string[]) {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const code = await runSrijikaCli(['affected-tests', '--project', root, '--json', ...args]);
    const result = JSON.parse(String(output.mock.lastCall?.[0])) as AffectedTestPlan & {
      execution: unknown;
    };
    return { code, ...result };
  } finally {
    output.mockRestore();
  }
}

it('traverses the complete contract graph through cycles without a page or depth limit', () => {
  const location = sourceAt('src/menu.resource.ts');
  const graph: BackendImpactGraph = {
    revision: 'r',
    nodes: [{ id: 'menu/field/price', kind: 'field', location, label: 'price' }],
    edges: [],
  };
  for (let i = 1; i <= 125; i++) {
    const id = 'caller/' + i;
    graph.nodes.push({ id, kind: 'logic', location, label: id });
    graph.edges.push({ from: id, to: graph.nodes[i - 1]!.id, reason: 'uses', location });
  }
  graph.edges.push({ from: 'caller/2', to: 'caller/125', reason: 'cycle', location });
  for (let i = 0; i < 102; i++) {
    const id = 'test/' + i;
    graph.nodes.push({ id, kind: 'test', location: sourceAt('test/' + i + '.test.ts'), label: id });
    graph.edges.push({ from: id, to: 'caller/125', reason: 'checks', location });
  }
  const result = planAffectedTests(graph, ['caller/100', 'menu/field/price', 'menu/field/price']);
  expect(result.mode).toBe('selected');
  expect(result.tests).toHaveLength(102);
  expect(result.tests[0]?.reasons.map((r) => r.selector)).toEqual([
    'caller/100',
    'menu/field/price',
  ]);
});

it('defaults to a plan, deduplicates and runs a selection only when explicitly requested', async () => {
  const planned = await invoke('src/shared/menu.mjs', 'file/src/view.mjs');
  expect(planned).toMatchObject({
    code: 0,
    mode: 'selected',
    execution: null,
    tests: [{ file: 'src/view.test.mjs' }],
  });
  expect(planned.tests[0]?.reasons).toHaveLength(2);
  const ran = await invoke('src/view.test.mjs', '--runner', 'node');
  expect(ran).toMatchObject({ code: 0, execution: { success: true, passed: 1, failed: 0 } });
  expect(await invoke('--all', '--runner', 'node')).toMatchObject({
    code: 1,
    mode: 'all',
    execution: { success: false, failed: 1 },
  });
});

it('blocks partial coverage, deleted changes and unresolved dynamic dependencies', async () => {
  expect(await invoke('deleted.mjs', 'src/view.mjs', '--runner', 'node')).toMatchObject({
    code: 1,
    mode: 'fallback',
    execution: null,
  });
  await save('src/unused.mjs', 'export const value=1;');
  expect((await invoke('src/unused.mjs')).warnings.join()).toContain('No affected tests');
  await save('src/dynamic.mjs', 'const load = page => import(page);');
  const result = await invoke('src/view.mjs', '--runner', 'node');
  expect(result).toMatchObject({ code: 1, mode: 'fallback', execution: null });
  expect(result.warnings.join()).toContain('Unresolved connection in src/dynamic.mjs');
  expect((await invoke('--all')).tests).toHaveLength(2);
});

it('rejects runner strings, unsafe or linked paths and missing test evidence', async () => {
  await expect(invoke('../view.test.mjs')).rejects.toThrow(/relative/);
  await expect(invoke('--runner', 'node --test', 'src/view.mjs')).rejects.toThrow(/runner/);
  await expect(invoke('--all', 'src/view.mjs')).rejects.toThrow(/alone/);
  await save('src/empty.test.mjs', '// placeholder');
  expect(await invoke('src/empty.test.mjs', '--runner', 'node')).toMatchObject({
    code: 1,
    execution: { success: false, unverified: ['src/empty.test.mjs'] },
  });
  await save('src/empty.test.mjs', "import test from 'node:test'; test.skip('pending',()=>{});");
  expect((await invoke('src/empty.test.mjs', '--runner', 'node')).code).toBe(1);
  await link(join(root, 'src/view.test.mjs'), join(root, 'src/alias.test.mjs'));
  await expect(invoke('src/alias.test.mjs', '--runner', 'node')).rejects.toThrow(/links/);
  await symlink(join(root, 'src/view.test.mjs'), join(root, 'src/symlink.test.mjs'));
  await expect(invoke('src/symlink.test.mjs', '--runner', 'node')).rejects.toThrow(/symbolic link/);
});

it('blocks selection on unresolved relative scripts while ignoring stylesheet imports', async () => {
  await save('src/other.test.mjs', "import './style.css';" + passing);
  expect((await invoke('src/view.mjs')).mode).toBe('selected');
  for (const path of ['./missing.mjs', './unknown']) {
    await save('src/other.test.mjs', "import '" + path + "';" + passing);
    expect(await invoke('src/view.mjs', '--runner', 'node')).toMatchObject({
      mode: 'fallback',
      code: 1,
      execution: null,
    });
  }
});

it('uses compatible source extensions for explicit module imports', async () => {
  for (const [name, extension, source] of [
    ['price', 'mjs', 'mts'],
    ['discount', 'cjs', 'cts'],
  ] as const) {
    await save('src/' + name + '.ts', 'export const price = 1;');
    const path = 'src/' + name + '.' + source;
    await save(path, 'export const price = 2;');
    const consumer = 'src/' + name + '.test.ts';
    await save(consumer, "import './" + name + '.' + extension + "';");
    expect(await invoke(path)).toMatchObject({
      mode: 'selected',
      tests: [{ file: consumer }],
    });
  }
});

it('blocks incomplete selections for ambiguous modules and missing explicit aliases', async () => {
  const paths = { '@shop/*': ['src/*'], '*': ['src/*'] };
  await save('tsconfig.json', JSON.stringify({ compilerOptions: { paths } }));
  await save('src/price.ts', 'export const price = 1;');
  await save('src/other.test.mjs', "import '@shop/price';" + passing);
  expect(await invoke('src/price.ts')).toMatchObject({
    mode: 'selected',
    tests: [{ file: 'src/other.test.mjs' }],
  });
  await save('src/price.js', 'export const price = 2;');
  for (const name of ['./price', '@shop/price', '@shop/missing', './price.mjs']) {
    await save('src/other.test.mjs', "import '" + name + "';" + passing);
    expect(await invoke('src/view.mjs', '--runner', 'node')).toMatchObject({
      mode: 'fallback',
      warnings: ['Unresolved connection in src/other.test.mjs'],
      code: 1,
      execution: null,
    });
  }
});
