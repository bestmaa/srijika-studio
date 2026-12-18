import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished } from 'vitest';
import { SrijikaProjectFileSystem } from '../src/project-filesystem.js';
import { loadBackendImpact } from '../src/backend/workspace-impact.js';
import { traceImpact } from '../src/backend/impact.js';
import { rustImpact } from '../src/backend/impact-rust.js';
import { inspectRustArchitecture } from '../src/backend/rust-analyzer.js';
import { nativeSources } from '../src/backend/modules/native.js';
import { rustModules } from '../src/backend/modules/native-rust.js';

const cargo = '[package]\nname="shop-api"\nversion="1.0.0"\n';
const rust = 'srijika.rust.json';
const orders = 'src/features/orders/mod.rs';
const local = 'src/features/orders/parts.rs';

async function project(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'rust-impact-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const fs = await SrijikaProjectFileSystem.open(root);
  async function add(path: string, source: string) {
    await mkdir(dirname(fs.resolve(path)), { recursive: true });
    await writeFile(fs.resolve(path), source);
  }
  await Promise.all(Object.entries(files).map(([file, source]) => add(file, source)));
  return { fs, add };
}

it('traces private parts and tests with active cfg and exact source locations', async () => {
  const { fs } = await project({
    'Cargo.toml': cargo,
    'src/lib.rs': 'pub mod features;',
    'src/features/mod.rs': 'pub mod orders;',
    [orders]: `mod parts;
#[cfg(not(test))]
pub fn status(){parts::cancel()}
#[cfg(test)] mod tests {
    #[test]
    fn confirms_cancel(){super::parts::cancel()}
    #[cfg(feature="hidden")] #[test] fn excluded(){}
    fn helper(){}
}`,
    [local]: 'pub(super) fn cancel(){}',
    'tests/orders.rs': `use shop_api::features::orders;
use std::collections::HashMap;
// #[test] fn in_comment() {}
const LABEL:&str = "#[test] fn in_literal()";
#[test] fn status(){orders::status()}`,
    'target/ignored.rs': '#[test] fn ignored(){}',
    '.srijika/generated/mod.rs': '#[test] fn generated(){}',
  });
  const scan = await rustImpact(fs);
  expect(scan).toEqual(await rustImpact(fs));
  const unit = scan.files.find((f) => f.path === orders)!;
  expect(unit.tests).toEqual([{ name: 'tests::confirms_cancel', line: 6, column: 8 }]);
  expect(
    unit.imports.filter((i) => i.path === local).map(({ line, column }) => [line, column]),
  ).toEqual([
    [1, 5],
    [3, 17],
    [6, 26],
  ]);
  const test = scan.files.find((f) => f.path === 'tests/orders.rs')!;
  expect(test.tests).toEqual([{ name: 'status', line: 5, column: 12 }]);
  expect(test.imports[0]).toMatchObject({ path: orders, line: 1 });
  expect(test.imports.some((i) => i.line === 2)).toBe(false);
  expect(test.imports.every((i) => i.path)).toBe(true);
  expect(scan.files.filter((f) => f.tests)).toHaveLength(2);
});

it('keeps inherited macro shadows when tracing a path-mounted Cargo test helper', async () => {
  const { fs } = await project({
    'Cargo.toml': cargo,
    'src/lib.rs': 'pub fn run(){}',
    'tests/orders.rs': [
      '#[cfg(test)] macro_rules! assert { ($value:expr) => {} }',
      '#[path="mount/adapter.rs"] mod helper;',
      '#[test] fn verify(){helper::detail::check()}',
    ].join('\n'),
    'tests/mount/adapter.rs': 'pub mod detail;',
    'tests/mount/detail.rs': 'pub fn check() { assert!(true); std::assert!(true); }',
  });
  const { files } = await rustImpact(fs);
  const child = 'tests/mount/detail.rs';
  expect(files.find((f) => f.path === 'tests/orders.rs')?.imports).toContainEqual(
    expect.objectContaining({ path: child, line: 3 }),
  );
  expect(files.flatMap((f) => f.imports.filter((i) => !i.path))).toEqual([
    { reason: 'Unresolved Rust expansion', line: 1, column: 18 },
  ]);
});

it('resolves nested test helpers shared by independent Cargo targets', async () => {
  const { fs } = await project({
    'Cargo.toml': cargo,
    'src/lib.rs': 'pub fn price(){}',
    'tests/billing.rs': 'mod common; #[test] fn billing(){common::check()}',
    'tests/orders.rs': 'mod common; #[test] fn orders(){common::check()}',
    'tests/common/mod.rs': 'mod verify; pub fn check(){verify::check()}',
    'tests/common/verify.rs': 'pub(super) fn check(){shop_api::price()}',
  });
  const result = await rustImpact(fs);
  expect(result.files.flatMap((f) => f.imports.filter((i) => !i.path))).toEqual([]);
  expect(result.files.find((f) => f.path === 'tests/common/mod.rs')?.imports[0]?.path).toEqual(
    'tests/common/verify.rs',
  );
  expect(result.files.find((f) => f.path === 'tests/common/verify.rs')?.imports[0]?.path).toEqual(
    'src/lib.rs',
  );
});

it('honors explicit macro edges and shows unresolved declarations without echoing arguments', async () => {
  const { fs, add } = await project({
    'Cargo.toml': cargo,
    'src/lib.rs': 'mod billing;\nmod absent;\nfn run(){register!("unlisted-token");}',
    'src/billing.rs': 'pub fn total(){}',
  });
  const before = await rustImpact(fs);
  const entry = before.files.find((f) => f.path === 'src/lib.rs')!;
  expect(entry.imports.filter((i) => !i.path).map((i) => i.line)).toEqual([2, 3]);
  expect(JSON.stringify(entry.imports)).not.toContain('unlisted-token');
  await add(
    rust,
    JSON.stringify({
      version: 1,
      edges: [{ file: 'src/lib.rs', line: 3, targets: ['src/billing.rs'] }],
    }),
  );
  const after = await rustImpact(fs);
  expect(after.inputs).toContainEqual(expect.stringMatching(/^srijika\.rust\.json:[0-9a-f]{64}$/u));
  expect(after.files.find((f) => f.path === 'src/lib.rs')?.imports).toContainEqual({
    path: 'src/billing.rs',
    line: 3,
    column: 10,
    reason: 'Explicit Rust dependency',
  });
});

it('hashes each local manifest and follows a renamed path dependency in an integration test', async () => {
  const { fs, add } = await project({
    'Cargo.toml': '[workspace]\nmembers=["app","money"]',
    'money/Cargo.toml': '[package]\nname="money"',
    'money/src/lib.rs': 'pub fn price(){}',
    'app/Cargo.toml': cargo + '[dependencies]\nrates={package="money",path="../money"}',
    'app/src/main.rs': 'fn main(){}',
    'app/tests/ledger/main.rs': '#[test] fn total(){rates::price()}',
  });
  const before = await rustImpact(fs);
  expect(before.inputs.map((line) => line.split(':')[0])).toEqual([
    'Cargo.toml',
    'app/Cargo.toml',
    'money/Cargo.toml',
  ]);
  expect(before.files.find((f) => f.tests)?.imports[0]).toMatchObject({ path: 'money/src/lib.rs' });
  await add('money/Cargo.toml', '[package]\nname="money"\nversion="1.1.0"');
  expect((await rustImpact(fs)).inputs).not.toEqual(before.inputs);
});

const source = fileURLToPath(new URL('../../../examples/rust-postgres/', import.meta.url));
async function starter() {
  const [manifest, bindings] = await Promise.all(
    ['Cargo.toml', 'srijika.bindings.json'].map((name) => readFile(join(source, name), 'utf8')),
  );
  const root = await project({
    'Cargo.toml': manifest!,
    'srijika.database.json': JSON.stringify({ version: 1, driver: 'postgres' }),
    'srijika.bindings.json': bindings!,
  });
  await cp(join(source, 'src'), root.fs.resolve('src'), { recursive: true });
  return { ...root, manifest: manifest! };
}

it('scans the managed starter and installed Rust modules without reading sibling crates or generated files', async () => {
  const { fs, add } = await starter();
  await nativeSources(
    fs,
    '',
    'rust',
    Object.keys(rustModules),
    (file, text) => add(file, text),
    {},
    {},
  );
  await add('.srijika/generated/backend/rust-postgres/mod.rs', 'invalid Rust'.repeat(30000));
  expect((await inspectRustArchitecture(fs)).diagnostics).toEqual([]);
  const scan = await rustImpact(fs);
  expect(scan.files.flatMap((f) => f.imports.filter((i) => !i.path))).toEqual([]);
  expect(scan.files.some((f) => f.path.includes('.srijika/') || f.path.startsWith('..'))).toBe(
    false,
  );
  expect(scan.files.some((f) => f.path === 'src/shared/modules/settings/mod.rs')).toBe(true);
  const action = 'src/features/orders/operations/cancel/';
  expect(scan.files.find((f) => f.path === action + 'mod.rs')?.imports).toContainEqual(
    expect.objectContaining({ path: action + 'shipping.rs', line: 20, column: 17 }),
  );
  const tests = scan.files.flatMap((f) => f.tests?.map((t) => t.name) ?? []);
  expect(tests).toContain('nested_routes_and_only_published_files');
  await add(action + 'shipping.rs', 'pub(super) fn quote(){custom!()}');
  expect((await inspectRustArchitecture(fs)).diagnostics).toContainEqual(
    expect.objectContaining({ file: action + 'shipping.rs', code: 'backend/rust-edge' }),
  );
});

it.each([
  ['native-gateways', 'quote'],
  ['rust-postgres', 'cancel'],
] as const)(
  'traces the bundled %s Rust example without a database file',
  async (example, operation) => {
    const root = fileURLToPath(new URL('../../../examples/' + example + '/', import.meta.url));
    const fs = await SrijikaProjectFileSystem.open(root);
    expect((await inspectRustArchitecture(fs)).diagnostics).toEqual([]);
    const { graph } = await loadBackendImpact(root, undefined, 'rust');
    const affected = (id: string) =>
      traceImpact(graph, id, 'downstream').items.map((i) => i.node.id);
    const shipping = 'file/src/features/orders/operations/' + operation + '/shipping.rs';
    expect(affected(shipping)).toContain('orders/operation/' + operation);
    if (operation === 'quote')
      expect(affected('gateway/shipping')).toContain('orders/operation/quote');
  },
);

it('only recognizes the exact sibling crate and hook of the bundled gateway example', async () => {
  const files = ['Cargo.toml', 'srijika.bindings.json', 'src/main.rs'];
  const root = fileURLToPath(new URL('../../../examples/native-gateways/', import.meta.url));
  const data = Object.fromEntries(
    await Promise.all(
      files.map(async (path) => [path, await readFile(join(root, path), 'utf8')] as const),
    ),
  );
  const { fs, add } = await project(data);
  await add('Cargo.toml', data['Cargo.toml']!.replace('backend-gateways', 'private'));
  await expect(rustImpact(fs)).rejects.toThrow('inside the workspace');
  await add('Cargo.toml', data['Cargo.toml']!);
  await add(
    'srijika.bindings.json',
    data['srijika.bindings.json']!.replace('quote.rs', 'changed.rs'),
  );
  await expect(rustImpact(fs)).rejects.toThrow('inside the workspace');
});

it('retains Cargo confinement for unrecognized paths, projects and generation overrides', async () => {
  const { fs, add, manifest } = await starter();
  for (const changed of [
    manifest.replace('srijika-orders', 'other'),
    manifest.replace('srijika-orders', 'srijika-quote'),
    manifest + 'srijika-gateways={path="../../crates/backend-gateways"}',
    manifest.replace('../../crates/backend-identity', '../../private'),
    manifest + 'another={path="../../crates/backend-storage"}',
    manifest + '\n[dev-dependencies]\nsrijika-storage={path="../../crates/backend-storage"}',
  ]) {
    await add('Cargo.toml', changed);
    await expect(rustImpact(fs)).rejects.toThrow('inside the workspace');
  }
  await add('Cargo.toml', manifest);
  await add('src/main.rs', '#[path="../secrets/mod.rs"] pub mod generated;');
  await expect(rustImpact(fs)).rejects.toThrow('inside the workspace');
});

it.skipIf(process.platform === 'win32')(
  'rejects symlinks while discovering integration tests',
  async () => {
    const { fs } = await project({ 'Cargo.toml': cargo, 'src/lib.rs': '' });
    await symlink('src', fs.resolve('tests'));
    await expect(rustImpact(fs)).rejects.toThrow(/symbolic link/u);
  },
);
