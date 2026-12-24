import { mkdir, mkdtemp, realpath, writeFile, rm, symlink, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import {
  discoverCargoTargets,
  type CargoReport,
} from '../../packages/developer-engine/src/cargo-targets';
import { discoverWorkspaceApps } from '../../packages/developer-engine/src/workspace-discovery';
import { runSrijikaCli } from '../../packages/cli/src/cli';

let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'cargo-targets-')));
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});
async function put(file: string, source: string) {
  await mkdir(join(root, dirname(file)), { recursive: true });
  await writeFile(join(root, file), source);
}
const pkg = (id: string) => '[package]\nname="' + id + '"\nversion="1.0.0"\nedition="2021"\n';

async function fixture() {
  await put(
    'Cargo.toml',
    `[workspace]
members=["crates/*"]
exclude=["extra"]
resolver="2"
[workspace.dependencies]
money = { package="sale-price",path="crates/shared",features=["audit"] }
`,
  );
  await put('Cargo.lock', 'version = 4\n');
  await put('.cargo/config.toml', '[build]\njobs = 2');
  await put(
    'crates/shared/Cargo.toml',
    pkg('sale-price') +
      `[lib]
name="price_math"
[features]
audit=[]
`,
  );
  await put('crates/shared/src/lib.rs', 'pub mod amounts;\npub struct Money;');
  await put('crates/shared/src/amounts.rs', 'pub fn price() -> i32 { 33 }');
  await put(
    'crates/host/Cargo.toml',
    pkg('shop') +
      `[dependencies]
money.workspace=true
[[bin]]
name="print"
path="tools/print.rs"
required-features=["receipts"]
[features]
receipts=[]
`,
  );
  await put('crates/host/src/main.rs', 'fn main() { println!("{}",money::amounts::price()); }');
  await put('crates/host/tools/print.rs', 'fn main() {}');
  await put('crates/host/tests/check.rs', '#[test] fn ok() {}');
  await put(
    'crates/web/Cargo.toml',
    pkg('shop-web') +
      `[lib]
crate-type=["cdylib","rlib"]
[features]
default=["prices"]
prices=["dep:money"]
[target.'cfg(target_arch = "wasm32")'.dependencies]
money={workspace=true,optional=true}
`,
  );
  await put(
    'crates/web/src/lib.rs',
    `// pub fn fake() {}
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen(js_name = getPrice)]
pub fn web_price() -> i32 { 33 }
pub(crate) fn hidden() {}
`,
  );
  await put('extra/Cargo.toml', '[workspace]\nmembers=["core"]');
  await put('extra/core/Cargo.toml', pkg('helper'));
  await put('extra/core/src/lib.rs', 'pub struct Invoice;');
  await put('target/stale/Cargo.toml', 'invalid');
}
const find = (report: CargoReport, name: string) => report.crates.find((c) => c.name === name)!;

it('preserves namespaces, explicit and automatic targets, inherited aliases and optional web edges offline', async () => {
  await fixture();
  vi.stubEnv('PATH', '');
  const report = await discoverCargoTargets(root);
  expect(report.unknown).toEqual([]);
  expect(find(report, 'helper').workspace).toBe('extra/Cargo.toml');
  const lib = find(report, 'sale-price');
  expect(lib.workspace).toBe('Cargo.toml');
  expect(lib.inputs).toContain('.cargo/config.toml');
  expect(lib.targets).toMatchObject([
    {
      name: 'price_math',
      exports: [{ name: 'price', file: 'crates/shared/src/amounts.rs' }, { name: 'Money' }],
    },
  ]);
  const host = find(report, 'shop');
  expect(host.targets).toMatchObject([
    { kind: 'bin', name: 'print', requiredFeatures: ['receipts'] },
    { kind: 'bin', name: 'shop', file: 'crates/host/src/main.rs' },
    { kind: 'test', name: 'check' },
  ]);
  expect(host.dependencies).toMatchObject([
    { alias: 'money', name: 'sale-price', crate: lib.id, features: ['audit'] },
  ]);
  const web = find(report, 'shop-web');
  expect(web.features).toEqual({ default: ['prices'], prices: ['dep:money'] });
  expect(web.dependencies).toMatchObject([
    { optional: true, crate: lib.id, cfg: 'cfg(target_arch = "wasm32")' },
  ]);
  expect(web.targets).toMatchObject([
    {
      name: 'shop_web',
      kind: 'lib',
      types: ['cdylib', 'rlib'],
      exports: [
        {
          name: 'web_price',
          exported: 'getPrice',
          line: 4,
          web: true,
          cfg: ['cfg(target_arch = "wasm32")'],
        },
      ],
    },
  ]);
});

it('discovers implicit path members and keeps excluded packages separate', async () => {
  await put(
    'Cargo.toml',
    pkg('main') +
      '[workspace]\nexclude=["extra"]\n[build-dependencies]\nnew_name={path="a",package="math"}\n[dev-dependencies]\nextra={path="extra"}',
  );
  await put('src/lib.rs', 'pub mod local { pub enum Value { One } }');
  await put('a/Cargo.toml', pkg('math') + '[dependencies]\noptional={version="1",optional=true}');
  await put('a/src/lib.rs', 'pub fn one(){}');
  await put('extra/Cargo.toml', pkg('extra'));
  await put('extra/src/lib.rs', 'pub fn sample() {}');
  const result = await discoverCargoTargets(root);
  expect(result.unknown).toEqual([]);
  expect(find(result, 'math')).toMatchObject({
    workspace: 'Cargo.toml',
    features: { optional: ['dep:optional'] },
  });
  expect(find(result, 'extra').workspace).toBeNull();
  expect(find(result, 'main').targets[0]?.exports.map((e) => e.name)).toEqual(['Value']);
  expect(find(result, 'main').dependencies).toMatchObject([
    { kind: 'dev', crate: 'extra/Cargo.toml' },
    { kind: 'build', alias: 'new_name', crate: 'a/Cargo.toml' },
  ]);
});

it('tracks generated inputs, unavailable modules and missing path dependencies without running the build', async () => {
  await put(
    'Cargo.toml',
    pkg('host') +
      `[dependencies]
dep={path="not-created"}
`,
  );
  await put('src/lib.rs', 'include!(concat!(env!("OUT_DIR"), "/generated.rs"));\npub mod missing;');
  await put('build.rs', 'fn main(){std::fs::write("side-effect","bad").unwrap();}');
  const report = await discoverCargoTargets(root);
  expect(report.unknown.map((u) => u.reason)).toEqual(
    expect.arrayContaining([
      'generated-input',
      'build-script',
      'missing-module',
      'missing-path-dependency',
    ]),
  );
  expect(report.crates[0]?.targets.map((t) => t.kind)).toEqual(['lib', 'build']);
  expect(await readdir(root)).not.toContain('side-effect');
});

it('adds revision-bound local evidence only when explicitly requested and keeps static data on failure', async () => {
  await put('Cargo.toml', pkg('bridge'));
  await put('src/lib.rs', 'pub use inner::item;');
  const original = await discoverCargoTargets(root);
  const item = { name: 'item', exported: 'item', file: 'src/lib.rs', line: 1, web: false };
  const enriched = await discoverCargoTargets(root, {
    enrich: ({ revision, targets }) => {
      expect(revision).toBe(original.revision);
      expect(targets).toEqual([{ crate: 'Cargo.toml', name: 'bridge', file: 'src/lib.rs' }]);
      return Promise.resolve({
        revision,
        exports: [{ crate: 'Cargo.toml', target: 'src/lib.rs', item }],
      });
    },
  });
  expect(enriched.crates[0]?.targets[0]?.exports).toEqual([{ ...item, source: 'service' }]);
  expect(enriched.revision).not.toBe(original.revision);
  for (const enrich of [
    () => Promise.reject(new Error('unavailable')),
    () => Promise.resolve({ revision: 'old', exports: [] }),
    () =>
      Promise.resolve({
        revision: original.revision,
        exports: [
          { crate: 'Cargo.toml', target: 'src/lib.rs', item: { ...item, file: '../outside.rs' } },
        ],
      }),
  ]) {
    const report = await discoverCargoTargets(root, { enrich });
    expect(report.crates).toEqual(original.crates);
    expect(report.unknown).toContainEqual({ file: 'Cargo.toml', reason: 'service-unavailable' });
  }
});

it('keeps Cargo inspection opt-in on mixed workspaces and portable through the CLI', async () => {
  await fixture();
  await put(
    'srijika.workspace.json',
    JSON.stringify({ version: 3, apps: [{ id: 'host', root: 'crates/host', kind: 'package' }] }),
  );
  expect((await discoverWorkspaceApps(root)).cargo).toBeUndefined();
  const report = (await discoverWorkspaceApps(root, { cargo: true })).cargo!;
  expect(report.crates).toHaveLength(4);
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  expect(await runSrijikaCli(['workspace', 'discover', root, '--cargo', '--json'])).toBe(0);
  expect(JSON.parse(String(log.mock.lastCall?.[0]))).toEqual(report);
});

it('refuses escaping or linked inputs, oversized scans and unreleasable identifiers', async () => {
  await put('Cargo.toml', pkg('safe') + '[dependencies]\nbad={path="../outside"}');
  await expect(discoverCargoTargets(root)).rejects.toThrow(/refused/);
  await put('Cargo.toml', pkg('safe'));
  await put('src/lib.rs', 'x'.repeat(256 * 1024 + 1));
  await expect(discoverCargoTargets(root)).rejects.toThrow(/refused/);
  await put('src/lib.rs', 'pub fn withheld_name() {}');
  await put('src/srijika.disclosure.json', '{"version":1,"excludeText":["withheld_name"]}');
  await expect(discoverCargoTargets(root)).rejects.toThrow(/^Cargo discovery refused/);
  await put('src/srijika.disclosure.json', '{"version":1,"excludePaths":["lib.rs"]}');
  const hidden = await discoverCargoTargets(root);
  expect(hidden.unknown).toContainEqual({ file: '[withheld]', reason: 'disclosure' });
  expect(JSON.stringify(hidden)).not.toMatch(/withheld_name|lib\.rs/);
  if (process.platform === 'win32') return;
  await symlink(join(root, 'Cargo.toml'), join(root, 'src', 'extra.rs'));
  await expect(discoverCargoTargets(root)).rejects.toThrow(/refused/);
});

it('compares a cold read with one changed crate against fixed targets and local edges', async () => {
  await fixture();
  const read = async () => {
    const start = performance.now();
    const report = await discoverCargoTargets(root);
    const elapsedMs = performance.now() - start;
    const targets = report.crates.flatMap((c) => c.targets).length;
    const edges = report.crates
      .flatMap((c) => c.dependencies.filter((d) => d.crate).map((d) => c.name + ' -> ' + d.name))
      .sort();
    expect(targets).toBe(6);
    expect(edges).toEqual(['shop -> sale-price', 'shop-web -> sale-price']);
    return {
      report,
      metrics: { elapsedMs, crates: report.crates.length, targets, edges: edges.length },
    };
  };
  const cold = await read();
  await put('crates/shared/src/amounts.rs', 'pub fn price() -> i32 { 40 }');
  const changed = await read();
  expect(changed.report.revision).not.toBe(cold.report.revision);
  expect(
    changed.report.crates
      .filter((c) => find(cold.report, c.name).revision !== c.revision)
      .map((c) => c.name),
  ).toEqual(['sale-price']);
  expect((await discoverCargoTargets(root)).revision).toBe(changed.report.revision);
  if (process.env['SRIJIKA_CARGO_BENCHMARK'])
    console.info({ cold: cold.metrics, changed: changed.metrics });
});
