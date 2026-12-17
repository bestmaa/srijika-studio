import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';

const rust = 'srijika.rust.json';
const config = (cfg: string[] = [], edges: unknown[] = []) =>
  JSON.stringify({ version: 1, cfg, edges });
const library = 'src/lib.rs';
const cargo = '[package]\nname="bookings"\nversion="0.1.0"\nedition="2024"\n';
const money = 'src/shared/money/mod.rs';
const orders = 'src/features/orders/mod.rs';
const cancel = 'src/features/orders/operations/cancel.rs';
const update = 'src/features/orders/operations/update.rs';
const billing = 'src/features/billing.rs';
const base = {
  'Cargo.toml': cargo,
  [library]: 'pub mod shared;\npub mod features;',
  'src/features/mod.rs': 'pub mod orders;\npub mod billing;',
  [orders]: 'pub mod operations;\npub(crate) use operations::cancel::cancel as stop;',
  'src/features/orders/operations/mod.rs': 'pub mod cancel; pub mod update;',
  [cancel]: 'use crate::shared::money::cents;\npub fn cancel() -> i32 { cents(2) }',
  [update]: 'pub fn update() {}',
  [billing]: 'use crate::shared::money as m;\npub fn total() -> i32 { m::cents(7) }',
  'src/shared/mod.rs': 'pub mod money;',
  [money]: 'mod conversion;\npub use self::conversion::{value as cents};',
  'src/shared/money/conversion.rs': 'pub fn value(n:i32) -> i32 { n*100 }',
};
async function check(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'rust-arch-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await Promise.all(
    Object.entries(files).map(async ([path, text]) => {
      const target = join(root, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, text);
    }),
  );
  const result = await inspectBackendArchitecture(root);
  expect(await inspectBackendArchitecture(root, 'rust')).toEqual(result);
  return result;
}

it.each([false, true])('checks the same Rust owners with framework=%s', async (framework) => {
  const files = {
    ...base,
    'Cargo.toml': cargo + (framework ? '[dependencies]\naxum="0.8"\n' : ''),
    [library]:
      base[library] +
      (framework ? '\nuse axum::Router;\npub fn app() -> Router { Router::new() }' : '') +
      '\npub fn stop() -> i32 { features::orders::stop() }',
    [cancel]: base[cancel] + '\n// blank\n\n' + 'const _: i32 = 1;\n'.repeat(26),
  };
  const ok = await check(files);
  expect(ok.diagnostics).toEqual([]);
  expect(ok.files.find((f) => f.path === cancel)).toMatchObject({
    owner: { kind: 'feature', root: 'src/features/orders/operations/cancel' },
    meaningfulLines: 28,
  });
  expect(ok.dependencies).toContainEqual(
    expect.objectContaining({ specifier: 'm::cents', target: { kind: 'local', path: money } }),
  );
  const bad = await check({
    ...files,
    [cancel]: files[cancel] + 'const _:i32=1;',
    [billing]: 'use crate::features::orders::stop as action;',
    [update]: 'use super::cancel::cancel;',
  });
  expect(bad.diagnostics.map((d) => [d.file, d.line, d.code])).toEqual([
    [billing, 1, 'backend/import'],
    [cancel, 31, 'backend/line-limit'],
    [update, 1, 'backend/import'],
  ]);
});

it('keeps inline owners distinct even when both imports are in the same physical file', async () => {
  const result = await check({
    'Cargo.toml': cargo,
    [library]: [
      'mod features {',
      '  pub mod orders { pub fn place(){} }',
      '  pub mod stock { use super::orders as sales; fn test() { sales::place() } }',
      '}',
    ].join('\n'),
  });
  expect(result.diagnostics.map((d) => [d.code, d.line, d.column])).toEqual([
    ['backend/import', 3, 23],
    ['backend/import', 3, 59],
  ]);
});

it('prevents an alias, visibility modifier or path attribute from escaping an owner', async () => {
  const result = await check({
    ...base,
    [billing]:
      'use crate::shared::money as m;\nuse m::conversion::value;\n#[path="orders/operations/cancel.rs"]\nmod hidden;',
    [update]: 'use crate::features::orders::operations::cancel as original;',
  });
  expect(result.diagnostics.map((d) => [d.code, d.file])).toEqual(
    expect.arrayContaining([
      ['backend/rust-visibility', billing],
      ['backend/import', billing],
      ['backend/import', update],
    ]),
  );
});

it('rejects direct shared internals, resolves re-export aliases and checks cycles across inline modules', async () => {
  const result = await check({
    ...base,
    [money]:
      'pub mod conversion;\npub use self::conversion::value as cents;\nuse super::rates::fee;',
    'src/shared/mod.rs':
      'pub mod money;\npub mod rates { use super::money::cents; pub fn fee(){} }',
    [billing]: 'use crate::shared::money::conversion::value;',
  });
  expect(result.diagnostics.map((d) => d.code).sort()).toEqual([
    'backend/import',
    'backend/shared-cycle',
  ]);
  expect(result.diagnostics.find((d) => d.code === 'backend/import')?.message).toContain(
    'src/shared/money',
  );
});

it('follows Cargo dependency aliases through a public library boundary without loading a build script', async () => {
  const result = await check({
    'Cargo.toml': '[workspace]\nmembers=["crates/*"]',
    'crates/app/Cargo.toml':
      cargo + '[dependencies]\nprices={package="calculator",path="../money"}',
    'crates/app/src/main.rs':
      'use prices::convert as convert_money;\nuse prices::internal;\nfn main() { convert_money(); }',
    'crates/money/Cargo.toml': cargo.replace('bookings', 'calculator'),
    'crates/money/build.rs': 'fn main(){ panic!("never execute") }',
    'crates/money/src/lib.rs':
      'mod utils; pub use utils::value as convert; pub(crate) fn internal() {}',
    'crates/money/src/utils.rs': 'pub fn value() {}',
  });
  expect(result.dependencies).toContainEqual(
    expect.objectContaining({
      specifier: 'prices::convert',
      target: { kind: 'local', path: 'crates/money/src/lib.rs' },
    }),
  );
  expect(result.diagnostics).toMatchObject([
    { code: 'backend/rust-visibility', file: 'crates/app/src/main.rs', line: 2 },
  ]);
});

it('evaluates feature conditions before checking file modules, cycles and line budgets', async () => {
  const files = {
    ...base,
    [library]: '#[cfg(feature="store")]\nmod features;\nmod shared;',
    [cancel]: 'pub fn cancel(){}\n' + 'const _:i32=1;\n'.repeat(28),
    [billing]: 'use crate::features::orders;',
  };
  const disabled = await check(files);
  expect(disabled.diagnostics).toEqual([]);
  expect(disabled.files.some((file) => file.path === cancel)).toBe(false);
  const enabled = await check({ ...files, [rust]: config(['feature=store']) });
  expect(enabled.diagnostics.map((d) => d.code)).toEqual(['backend/import', 'backend/line-limit']);
});

it('requires explicit macro targets, rejects stale lines and checks declared dependencies normally', async () => {
  const files = { ...base, [billing]: 'fn setup(){ register!(); }' };
  const edge = { file: billing, line: 1, targets: [money] };
  expect((await check(files)).diagnostics).toMatchObject([{ code: 'backend/rust-edge' }]);
  expect((await check({ ...files, [rust]: config([], [edge]) })).diagnostics).toEqual([]);
  for (const [targets, code] of [
    [[cancel], 'backend/import'],
    [['../outside.rs'], 'backend/unresolved'],
  ] as const) {
    expect(
      (await check({ ...files, [rust]: config([], [{ ...edge, targets }]) })).diagnostics,
    ).toMatchObject([{ code }]);
  }
  const stale = await check({ ...base, [rust]: config([], [edge]) });
  expect(stale.diagnostics).toMatchObject([{ file: rust, code: 'backend/rust-edge' }]);
});

it('keeps unresolved modules, ambiguous layouts and cyclic aliases visible', async () => {
  const result = await check({
    'Cargo.toml': cargo,
    [library]: 'mod a; mod unknown;\nuse self::two as one; use self::one as two;',
    'src/a.rs': '',
    'src/a/mod.rs': '',
  });
  expect(result.diagnostics.map((d) => d.code)).toEqual([
    'backend/ambiguous',
    'backend/unresolved',
    'backend/unresolved',
    'backend/unresolved',
  ]);
});

it('does not bind package scripts into the application or turn external self imports into alias loops', async () => {
  const result = await check({
    'Cargo.toml': cargo,
    'src/main.rs': 'use serde::{self, Serialize}; use std::fs; fn main(){}',
    'build.rs': 'extern crate serde; use std::fs; fn main(){}',
  });
  expect(result.diagnostics).toEqual([]);
  expect(result.dependencies.every((edge) => edge.target.kind === 'external')).toBe(true);
});
it('links unattached handwritten modules even without a manifest and checks standalone roots', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'loose-rust-')));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'src/features'), { recursive: true });
  await writeFile(join(dir, 'src/features/a.rs'), 'use crate::features::b::public;');
  await writeFile(join(dir, 'src/features/b.rs'), 'pub fn public(){}');
  const report = await inspectBackendArchitecture(dir, 'rust');
  expect(report.diagnostics).toMatchObject([{ code: 'backend/import' }]);
  expect(report.dependencies[0]?.target).toEqual({ kind: 'local', path: 'src/features/b.rs' });
});
it('honors an absolute Cargo dependency path even if a local module shadows the name', async () => {
  const result = await check({
    'Cargo.toml': cargo,
    [library]: 'mod serde { fn secret(){} } use ::serde::Deserialize;',
  });
  expect(result.diagnostics).toEqual([]);
  expect(result.dependencies.at(-1)?.target).toEqual({ kind: 'external' });
});

it('rejects direct access to the operations namespace even with a public item', async () => {
  const result = await check({
    'Cargo.toml': cargo,
    [library]:
      'pub mod features { pub mod stock { pub mod operations { pub fn reserve(){} } } } use features::stock::operations::reserve;',
  });
  expect(result.diagnostics).toMatchObject([{ code: 'backend/import' }]);
});
it('keeps sibling script modules outside the package source tree', async () => {
  const result = await check({
    'Cargo.toml': cargo,
    [library]: 'pub mod utils;',
    'src/utils.rs': 'pub fn other(){}',
    'tool.rs': 'mod utils; fn main(){utils::run()}',
    'utils.rs': 'pub fn run(){}',
  });
  expect(result.diagnostics).toEqual([]);
  expect(
    result.dependencies.filter((d) => d.location.file === 'tool.rs').map((d) => d.target),
  ).toEqual([
    { kind: 'local', path: 'utils.rs' },
    { kind: 'local', path: 'utils.rs' },
  ]);
});

it.each(['alt/mod.rs', 'alt/choice.rs'])(
  'resolves children of a #[path] module relative to %s and keeps the declared module name',
  async (path) => {
    const files = {
      'Cargo.toml': cargo,
      [library]: '#[path="' + path + '"] pub mod custom; pub fn run() { custom::child::f() }',
      ['src/' + path]: 'pub mod child; pub mod nested { #[path="other.rs"] pub mod detail; }',
      'src/alt/nested/other.rs': 'pub fn g(){}',
    };
    const result = await check({
      ...files,
      'src/alt/child.rs': 'pub fn f(){}',
      'src/custom/child.rs': 'pub fn unrelated(){}',
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.files.some((f) => f.path === 'src/custom/child.rs')).toBe(true);
    expect(result.dependencies).toContainEqual(
      expect.objectContaining({
        specifier: 'custom::child::f',
        target: { kind: 'local', path: 'src/alt/child.rs' },
      }),
    );
    const wrong = await check({ ...files, 'src/custom/child.rs': 'pub fn f(){}' });
    expect(wrong.diagnostics).toContainEqual(
      expect.objectContaining({ file: 'src/' + path, line: 1, code: 'backend/unresolved' }),
    );
  },
);

it('keeps feature ownership on descendants of a renamed namespace', async () => {
  const result = await check({
    'Cargo.toml': cargo,
    [library]: '#[path="features/mod.rs"] pub mod alternate;',
    'src/features/mod.rs': 'pub mod orders;',
    'src/features/orders.rs': 'pub fn f(){}',
  });
  expect(result.diagnostics).toMatchObject([
    { file: 'src/features/mod.rs', code: 'backend/import' },
  ]);
});

it('tracks active macro_rules shadows through file modules and checks their explicit edges', async () => {
  const files = {
    'Cargo.toml': cargo,
    [library]: [
      '#[cfg(feature="rules")]',
      'macro_rules! assert { ($value:expr) => { crate::features::orders::quote() } }',
      'pub mod features;',
    ].join('\n'),
    'src/features.rs': 'pub mod orders; pub mod billing;',
    'src/features/orders.rs': 'pub fn quote() {}',
    [billing]: 'pub fn check() {\n  assert!(true);\n  std::assert!(true);\n}',
  };
  expect((await check(files)).diagnostics).toEqual([]);
  const flags = ['feature=rules'];
  const active = await check({ ...files, [rust]: config(flags) });
  expect(active.diagnostics).toMatchObject([
    { file: billing, line: 2, column: 3, code: 'backend/rust-edge' },
  ]);
  const edge = { file: billing, line: 2, targets: ['src/features/orders.rs'] };
  const declared = await check({ ...files, [rust]: config(flags, [edge]) });
  expect(declared.diagnostics).toMatchObject([
    { file: billing, line: 2, column: 3, code: 'backend/import' },
  ]);
});

it('keeps a textual macro shadow local to subsequent descendants of the declaring scope', async () => {
  const invoke = 'pub fn check() { assert!(true); }';
  const result = await check({
    'Cargo.toml': cargo,
    [library]: [
      'mod siblings;',
      'mod group {',
      '  pub mod early;',
      '  macro_rules! assert { ($value:expr) => {} }',
      '  pub mod late;',
      '}',
      'mod unrelated;',
    ].join('\n'),
    'src/siblings.rs': invoke,
    'src/group/early.rs': invoke,
    'src/group/late.rs': invoke,
    'src/unrelated.rs': invoke,
  });
  expect(result.diagnostics).toMatchObject([
    { file: 'src/group/late.rs', code: 'backend/rust-edge' },
  ]);
});
