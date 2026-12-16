import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { inspectRustArchitecture } from '../src/backend/rust-analyzer.js';
import { readRustWorkspace } from '../src/backend/rust-workspace.js';
import { SrijikaProjectFileSystem } from '../src/project-filesystem.js';

async function project(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'rust-workspace-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const fs = await SrijikaProjectFileSystem.open(root);
  const write = async (file: string, source: string) => {
    const target = join(root, file);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, source);
  };
  await Promise.all(Object.entries(files).map(([file, source]) => write(file, source)));
  return { root, write, read: () => readRustWorkspace(fs) };
}

const api = '[package]\nname="orders-api"\n';
const library = '[package]\nname="order-lines"\n';

it('supports a manifest-free source tree and root scripts without scanning generated output', async () => {
  const { read, write } = await project({
    'target/debug/generated.rs': '',
    'node_modules/vendor/source.rs': '',
    '.srijika/generated/output.rs': '',
    'src/index.ts': '',
  });
  expect(await read()).toEqual({ sources: [], crates: [] });
  await write('tool.rs', 'fn main() {}');
  await write('src/features/billing/mod.rs', 'pub fn report() {}');
  expect(await read()).toEqual({
    sources: [
      { path: 'src/features/billing/mod.rs', source: 'pub fn report() {}' },
      { path: 'tool.rs', source: 'fn main() {}' },
    ],
    crates: [{ root: '', name: 'crate', entries: [], dependencies: new Map() }],
  });
  await write('src/main.rs', 'mod features;');
  expect((await read()).crates[0]?.entries).toEqual(['src/main.rs']);
});

it('resolves renamed inherited and transitive path dependencies without running Cargo or build scripts', async () => {
  const { read, root } = await project({
    'Cargo.toml': `[workspace]
members=["crates/*"]
exclude=["crates/ignored"]
[workspace.dependencies]
line-items={package="order-lines", path="crates/lines"}
axum={version="0.8",features=["json"]}`,
    'crates/api/Cargo.toml':
      api +
      `
[dependencies]
line-items.workspace=true
axum.workspace=true
third_party={git="https://example.invalid/library"}
[build-dependencies]
macro-tools={path="../../tools"}
`,
    'crates/api/src/main.rs': 'use line_items::price;',
    'crates/api/build.rs': 'fn main(){std::fs::write("executed","unexpected").unwrap();}',
    'crates/api/target/debug/macro.rs': 'compile_error!("unexpected");',
    'crates/lines/Cargo.toml':
      library +
      `
[dependencies.money]
path="../../helpers"
package="units"`,
    'crates/lines/src/lib.rs': 'pub mod features;',
    'crates/lines/src/features/pay/mod.rs': 'pub fn price() {}',
    'crates/ignored/Cargo.toml': 'not valid',
    'crates/ignored/src/main.rs': '',
    'tools/Cargo.toml': '[package]\nname="macro-tools"\n[lib]\nproc-macro=true',
    'tools/src/lib.rs': 'compile_error!("must not compile");',
    'helpers/Cargo.toml': '[package]\nname="units"',
    'helpers/src/lib.rs': '',
  });
  const result = await read();
  expect(result).toEqual(await read());
  expect(result.sources.map((s) => s.path)).toEqual([
    'crates/api/build.rs',
    'crates/api/src/main.rs',
    'crates/lines/src/features/pay/mod.rs',
    'crates/lines/src/lib.rs',
    'helpers/src/lib.rs',
    'tools/src/lib.rs',
  ]);
  expect(result.crates.map((c) => c.root)).toEqual([
    'crates/api',
    'crates/lines',
    'helpers',
    'tools',
  ]);
  expect(result.crates[0]).toEqual({
    root: 'crates/api',
    name: 'orders_api',
    entries: ['crates/api/src/main.rs'],
    dependencies: new Map([
      ['line_items', 'crates/lines/src/lib.rs'],
      ['macro_tools', 'tools/src/lib.rs'],
    ]),
  });
  expect(result.crates[1]?.dependencies).toEqual(new Map([['money', 'helpers/src/lib.rs']]));
  for (const path of ['crates/api/executed', 'Cargo.lock', 'target'])
    expect(existsSync(join(root, path))).toBe(false);
});

it('traces inherited aliases through the analyzer and applies line limits to build scripts', async () => {
  const { root } = await project({
    'Cargo.toml':
      '[workspace]\nmembers=["crates/*"]\n[workspace.dependencies]\nline-items={package="order-lines",path="crates/lines"}',
    'crates/api/Cargo.toml': api + '[dependencies]\nline-items.workspace=true',
    'crates/api/src/main.rs': 'use line_items::price;\nfn main() { price(); }',
    'crates/api/build.rs': 'fn main() {\n' + 'let _v = 0;\n'.repeat(27) + '}\n',
    'crates/lines/Cargo.toml': library,
    'crates/lines/src/lib.rs': 'pub fn price() -> u32 { 7 }',
  });
  const result = await inspectRustArchitecture(await SrijikaProjectFileSystem.open(root));
  expect(result.dependencies.find((edge) => edge.specifier === 'line_items::price')).toMatchObject({
    location: { file: 'crates/api/src/main.rs', line: 1 },
    target: { kind: 'local', path: 'crates/lines/src/lib.rs' },
  });
  expect(result.diagnostics).toMatchObject([
    { code: 'backend/line-limit', file: 'crates/api/build.rs', line: 29 },
  ]);
});

it('checks root scripts in a virtual workspace alongside its declared members', async () => {
  const { read } = await project({
    'Cargo.toml':
      '[workspace]\nmembers=["lines"]\n[patch.crates-io]\nexternal={git="https://example.invalid/project"}',
    'verify.rs': 'fn main() {}',
    'lines/Cargo.toml': library,
    'lines/src/lib.rs': 'pub mod utils;',
  });
  const { crates, sources } = await read();
  expect(crates.map((crate) => crate.root)).toEqual(['', 'lines']);
  expect(sources.map((source) => source.path)).toEqual(['lines/src/lib.rs', 'verify.rs']);
});

it('keeps both root targets, explicit members, library names, dev paths and conditional paths', async () => {
  const { read } = await project({
    'Cargo.toml':
      api +
      `
[workspace]
members=["lines"]
[lib]
path="src/lib.rs"
[[bin]]
name="orders"
path="src/main.rs"
[target.'cfg(unix)'.dependencies]
order-lines={path="./lines"}
[dev-dependencies]
test-helpers={path="utils"}
`,
    'src/main.rs': '',
    'src/lib.rs': '',
    'lines/Cargo.toml': library + '[lib]\nname="local_lines"',
    'lines/src/lib.rs': '',
    'utils/Cargo.toml': '[package]\nname="test-helpers"',
    'utils/src/lib.rs': '',
  });
  const { crates } = await read();
  expect(crates[0]).toEqual({
    root: '',
    name: 'orders_api',
    entries: ['src/lib.rs', 'src/main.rs'],
    dependencies: new Map([
      ['test_helpers', 'utils/src/lib.rs'],
      ['local_lines', 'lines/src/lib.rs'],
    ]),
  });
  expect(crates[1]?.name).toBe('local_lines');
});

it.each([
  ['[workspace]\nmembers=["../outside"]', /inside the workspace/],
  ['[workspace]\nmembers=["crates/**"]', /Unsupported Cargo path/],
  ['[workspace]\nmembers=["/tmp"]', /relative directory/],
  ['[workspace]\nmembers=["C:/outside"]', /relative directory/],
  ['[workspace]\nmembers=["target/generated"]', /outside generated/],
  [api + '[dependencies]\nleak={path="../outside"}', /inside the workspace/],
  [api + '[dependencies]\nlib.workspace=true', /missing workspace dependency/],
  [api + '[lib]\npath="../outside.rs"', /Unsupported Cargo target/],
  [api + '[dependencies]\nmissing={path="absent"}', /Missing local Cargo manifest/],
  [api + '[patch.crates-io]\nfoo={path="elsewhere"}', /patch/],
] as const)('fails closed for unsupported manifest %s', async (manifest, message) => {
  const { read } = await project({ 'Cargo.toml': manifest, 'src/main.rs': '' });
  await expect(read()).rejects.toThrow(message);
});

it('rejects broken TOML without exposing source data', async () => {
  const { read } = await project({ 'Cargo.toml': '[package]\nname="private value' });
  await expect(read()).rejects.toThrow(/^Invalid or unsupported TOML in Cargo\.toml\.$/);
});

it('rejects missing, mismatched, nested or ambiguous local libraries', async () => {
  const { read, write } = await project({
    'Cargo.toml': api + '[dependencies]\norder-lines={path="lines"}',
    'src/main.rs': '',
    'lines/Cargo.toml': library,
    'lines/src/main.rs': '',
  });
  await expect(read()).rejects.toThrow(/matching local library/);
  await write('lines/src/lib.rs', '');
  await write('lines/Cargo.toml', '[package]\nname="wrong"');
  await expect(read()).rejects.toThrow(/matching local library/);
  await write('lines/Cargo.toml', library + '[workspace]');
  await expect(read()).rejects.toThrow(/Nested Cargo workspace/);
  await write('lines/Cargo.toml', library);
  await write('extra/Cargo.toml', '[package]\nname="extra"');
  await write('extra/src/lib.rs', '');
  await write(
    'Cargo.toml',
    api + '[dependencies]\norder-lines={path="lines"}\norder_lines={package="extra",path="extra"}',
  );
  await expect(read()).rejects.toThrow(/Ambiguous local/);
});

it.skipIf(process.platform === 'win32')(
  'rejects linked members and linked source files',
  async () => {
    const { read, root, write } = await project({
      'Cargo.toml': api + '[dependencies]\norder-lines={path="linked"}',
      'src/main.rs': '',
      'lines/Cargo.toml': library,
      'lines/src/lib.rs': '',
    });
    await symlink('lines', join(root, 'linked'));
    await expect(read()).rejects.toThrow(/symbolic link/);
    await rm(join(root, 'linked'));
    await write('Cargo.toml', api);
    await symlink('../lines/src/lib.rs', join(root, 'src/lib.rs'));
    await expect(read()).rejects.toThrow(/symbolic link/);
  },
);

it('bounds source bytes, manifest bytes and workspace member counts', async () => {
  const { read, write } = await project({ 'src/lib.rs': '' });
  const large = ' '.repeat(256 * 1024 + 1);
  await write('Cargo.toml', api + large);
  await expect(read()).rejects.toThrow(/262144-byte read limit/);
  await write(
    'Cargo.toml',
    api + '[workspace]\nmembers=' + JSON.stringify(Array.from({ length: 129 }, (_, i) => 'c' + i)),
  );
  await expect(read()).rejects.toThrow(/128 paths/);
  await write('Cargo.toml', api);
  await write('src/lib.rs', large);
  await expect(read()).rejects.toThrow(/262144-byte read limit/);
});

it('enforces one aggregate byte budget across source files and manifests', async () => {
  const chunk = ' '.repeat(256 * 1024);
  const files = Object.fromEntries(
    Array.from({ length: 64 }, (_, index) => ['src/part' + index + '.rs', chunk]),
  );
  const { read } = await project({ 'Cargo.toml': api, 'src/main.rs': '', ...files });
  await expect(read()).rejects.toThrow(/16 MiB/);
});
