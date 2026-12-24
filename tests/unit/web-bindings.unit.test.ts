import { mkdir, mkdtemp, realpath, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { discoverCargoTargets } from '../../packages/developer-engine/src/cargo-targets';
import { readWebBindings } from '../../packages/developer-engine/src/web-bindings';
import {
  loadProjectImpact,
  taskMatches,
  focusView,
} from '../../packages/developer-engine/src/backend/context';
import { traceImpact, digest } from '../../packages/developer-engine/src/backend/impact';

let root: string;
const put = async (file: string, source: string) => {
  await mkdir(join(root, dirname(file)), { recursive: true });
  await writeFile(join(root, file), source);
};
const selector = 'rust/src/lib.rs#sum';
const js = 'throw Error("Do not execute"); export function add(value) { return value+1; }';
const dts = 'export function add(value:number):number;';
const rs = '#[wasm_bindgen(js_name = add)]\npub fn sum(value:i32)->i32 {value+1}';
const file = 'srijika.web-bindings.json';
async function manifest() {
  const crate = (await discoverCargoTargets(root)).crates[0]!;
  return {
    version: 1,
    bindings: [
      {
        crate: crate.id,
        target: 'src/lib.rs',
        revision: crate.revision,
        module: 'pkg/math.js',
        declarations: 'pkg/math.d.ts',
        exports: [{ rust: 'sum', js: 'add' }],
        sha256: { module: digest(js), declarations: digest(dts) },
      },
    ],
  };
}
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'web-exports-')));
  await put('srijika.config.json', '{}');
  await put(
    'Cargo.toml',
    '[package]\nname="math"\nversion="0.1.0"\n[lib]\ncrate-type=["cdylib"]\n',
  );
  await put('src/lib.rs', rs);
  await put('pkg/math.js', js);
  await put('pkg/math.d.ts', dts);
  await put(
    'src/wrapper.ts',
    'import {add as bump} from "../pkg/math.js"; export const total=(n:number)=>bump(n); export const unrelated=1;',
  );
  await put('src/index.ts', 'export {total as sumPrice} from "./wrapper.js";');
  await put(
    'src/controller.ts',
    'import {sumPrice as get} from "./index"; export function order(){return get(9)}',
  );
  await put('tests/order.test.ts', 'import {order} from "../src/controller.js"; order();');
  await put(
    'src/unrelated.ts',
    'import {unrelated} from "./wrapper"; export const item=unrelated;',
  );
  await put(
    'src/shadow.ts',
    'import {add} from "../pkg/math.js"; export function shadow(add:string){return add;}',
  );
  await put(file, JSON.stringify(await manifest()));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});
const consumers = [
  'pkg/math.js',
  'pkg/math.d.ts',
  'src/wrapper.ts',
  'src/index.ts',
  'src/controller.ts',
  'tests/order.test.ts',
].sort();
it('links a renamed Rust export to precisely its named references in impact, context and task', async () => {
  const t = performance.now();
  const { graph } = await loadProjectImpact(root);
  const start = performance.now();
  const trace = traceImpact(graph, selector, 'downstream');
  const elapsed = performance.now() - start;
  expect(trace.items.map((e) => e.node.location.file).sort()).toEqual(consumers);
  expect(
    focusView(graph, selector)
      .items.map((e) => ('node' in e ? e.node.location.file : ''))
      .sort(),
  ).toEqual(consumers);
  expect(
    taskMatches(graph, selector)
      .found.map((e) => e.node.location.file)
      .sort(),
  ).toEqual(consumers);
  expect(
    traceImpact(graph, selector, 'downstream', { testsOnly: true }).items[0]?.path.map(
      (e) => e.reason,
    ),
  ).toEqual([
    'Binds Rust export',
    'References imported symbol',
    'Re-exports named binding',
    'References imported symbol',
    'References imported symbol',
  ]);
  expect(await readFile(join(root, 'pkg/math.js'), 'utf8')).toBe(js);
  if (process.env['SRIJIKA_WEB_TRACE'])
    console.log({
      index: start - t,
      lookup: elapsed,
      bytes: Buffer.byteLength(JSON.stringify(trace)),
    });
});
it.each([
  ['missing', () => rm(join(root, 'pkg/math.js'))],
  ['source changed', () => put('src/lib.rs', rs + ' ')],
  ['renamed alias', () => put('src/lib.rs', rs.replace('add', 'next'))],
  ['declaration changed', () => put('pkg/math.d.ts', dts + ' ')],
  [
    'renamed declaration',
    async () => {
      const m = await manifest();
      const code = dts.replace('add', 'next');
      m.bindings[0]!.sha256.declarations = digest(code);
      await put('pkg/math.d.ts', code);
      await put(file, JSON.stringify(m));
    },
  ],
  [
    'escape',
    async () => {
      const m = await manifest();
      m.bindings[0]!.module = '../math.js';
      await put(file, JSON.stringify(m));
    },
  ],
] as const)('reports %s rather than accepting a stale edge', async (_, change) => {
  const { graph: before } = await loadProjectImpact(root);
  await change();
  const report = await readWebBindings(root);
  expect(report.bindings).toHaveLength(0);
  expect(report.unknown.length).toBeGreaterThan(0);
  const { graph } = await loadProjectImpact(root);
  expect(() => traceImpact(graph, selector, 'downstream', { revision: before.revision })).toThrow(
    /stale/i,
  );
  const result = taskMatches(graph, selector);
  expect(result.found.some((h) => h.node.kind === 'uncertain')).toBe(true);
  expect(result.found.some((h) => h.node.kind === 'test')).toBe(false);
});
it('exposes dynamic behavior as incomplete and preserves independent direct references', async () => {
  await put('src/dynamic.ts', 'export async function run(path:string){return import(path)}');
  const { graph } = await loadProjectImpact(root);
  const result = focusView(graph, selector);
  expect(result.items.some((i) => 'node' in i && i.node.label === 'dynamic-import')).toBe(true);
  expect(result.items.some((i) => 'node' in i && i.node.kind === 'test')).toBe(true);
});

it('follows locally renamed exports through both CLI queries', async () => {
  await put(
    'src/wrapper.ts',
    'import {add as bump} from "../pkg/math.js"; const next=(n:number)=>bump(n); export {next as total};',
  );
  await put('src/index.ts', 'import {total} from "./wrapper.js"; export {total as sumPrice};');
  const out = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    for (const command of ['context', 'task']) {
      await runSrijikaCli([command, selector, '--project', root, '--json']);
      expect(String(out.mock.lastCall?.[0])).toContain('order.test.ts');
    }
  } finally {
    out.mockRestore();
  }
});

it('traces a helper and a shorthand object without merging unrelated exports', async () => {
  await put(
    'src/wrapper.ts',
    'import {add} from "../pkg/math.js"; const helper=()=>add(1); export function total(){return helper()} export const api={add}; export const unrelated=1;',
  );
  const { graph } = await loadProjectImpact(root);
  const ids = traceImpact(graph, selector, 'downstream').items.map((x) => x.node.id);
  expect(ids).toContain('web/src/wrapper.ts#helper');
  expect(ids).toContain('web/src/wrapper.ts#api');
  expect(ids).toContain('web/tests/order.test.ts#');
  expect(ids.join()).not.toContain('unrelated');
});
it('respects nested exclusions for both bindings and consumer paths', async () => {
  const { graph: original } = await loadProjectImpact(root);
  await put(
    'src/srijika.disclosure.json',
    JSON.stringify({ version: 1, excludePaths: ['wrapper.ts'] }),
  );
  const page = focusView((await loadProjectImpact(root)).graph, selector);
  expect(JSON.stringify(page)).not.toContain('wrapper.ts');
  expect(page.revision).not.toBe(original.revision);
  await put(
    'pkg/srijika.disclosure.json',
    JSON.stringify({ version: 1, excludePaths: ['math.js'] }),
  );
  const report = await readWebBindings(root);
  expect(report.bindings).toHaveLength(0);
  expect(JSON.stringify(report)).not.toContain('math.js');
});
