import { expect, it } from 'vitest';
import { parseRust } from '../src/backend/rust-syntax.js';

const path = 'src/lib.rs';
function read(source: string, cfg: string[] = []) {
  const result = parseRust({ path, source }, new Set(cfg));
  expect(result.diagnostics).toEqual([]);
  return result;
}

it('preserves file module paths, nested scopes, raw names and visibility', () => {
  const code = [
    'pub(crate) mod features {',
    '  pub(super) mod orders {',
    '    #[path = r#"parts/total.rs"#]',
    '    mod r#type;',
    '    pub(self) type Key = u32;',
    '    pub struct Price(u32);',
    '    impl Price { pub fn new() -> Self { Self(0) } }',
    '    pub(super) fn total() {}',
    '  }',
    '}',
  ].join('\n');
  const { items } = read(code);
  expect(items.map((i) => [i.scope.join('.'), i.name, i.kind, i.visibility, i.path])).toEqual([
    ['', 'features', 'inline', 'crate', undefined],
    ['features', 'orders', 'inline', 'super', undefined],
    ['features.orders', 'type', 'module', 'private', 'parts/total.rs'],
    ['features.orders', 'Key', 'item', 'private', undefined],
    ['features.orders', 'Price', 'item', 'public', undefined],
    ['features.orders', 'total', 'item', 'super', undefined],
  ]);
  expect(items[2]?.location).toEqual({
    file: path,
    start: code.indexOf('r#type'),
    end: code.indexOf('r#type') + 6,
    line: 4,
    column: 9,
  });
});

it('expands grouped use trees, self, re-exports, wildcard and discarded aliases', () => {
  const { references } = read(
    [
      'mod api {',
      '  pub(crate) use crate::shared::{money::{self as m, round as total}, store::{self, Product}, cart::*};',
      '  use super::helpers::Inspect as _;',
      '  pub use ::vendor::r#type;',
      '  extern crate accounting as books;',
      '}',
    ].join('\n'),
  );
  expect(references.map((r) => [r.segments.join('::'), r.alias, r.visibility])).toEqual([
    ['crate::shared::money', 'm', 'crate'],
    ['crate::shared::money::round', 'total', 'crate'],
    ['crate::shared::store', undefined, 'crate'],
    ['crate::shared::store::Product', undefined, 'crate'],
    ['crate::shared::cart::*', undefined, 'crate'],
    ['super::helpers::Inspect', '_', 'private'],
    ['vendor::type', undefined, 'public'],
    ['accounting', 'books', 'private'],
  ]);
  for (const ref of references) expect(ref).toMatchObject({ scope: ['api'], kind: 'use' });
});

it('reports each qualified path once, including type parameters, patterns and expressions', () => {
  const { references } = read(
    [
      'mod api {',
      '  fn post(x: crate::orders::Order) -> super::Result {',
      '    let _ = self::store::get::<crate::types::Key>();',
      '    let _ = <crate::model::Row as lib::Trait>::load();',
      '    match x { domain::Order::Paid(_) => (), _ => () };',
      '    crate::orders::save(x)',
      '  }',
      '}',
    ].join('\n'),
  );
  expect(references.map((r) => r.segments.join('::'))).toEqual([
    'crate::orders::Order',
    'super::Result',
    'self::store::get',
    'crate::types::Key',
    'crate::model::Row',
    'lib::Trait',
    'domain::Order::Paid',
    'crate::orders::save',
  ]);
  for (const ref of references) expect(ref).toMatchObject({ scope: ['api'], kind: 'path' });
});

it('counts non-blank literal lines while excluding comments and preserves UTF-16 offsets', () => {
  const prefix = '  /* 🍽 nested /* comment */ */ ';
  const code = [
    '// private::skip',
    'fn f() {',
    ' /* line one',
    ' line two */',
    prefix + 'crate::a::call(); // x::y',
    ' let raw = r#"',
    ' // not a comment',
    '   ',
    ' crate::not_a_path',
    '"#;',
    ' let s = "\\n',
    ' /* literal */',
    '";',
    '}',
  ].join('\r\n');
  const result = read(code);
  expect(result.meaningfulLines.map((l) => l.line)).toEqual([2, 5, 6, 7, 9, 10, 11, 12, 13, 14]);
  const start = code.indexOf('crate::a');
  expect(result.references).toHaveLength(1);
  expect(result.references[0]?.location).toEqual({
    file: path,
    line: 5,
    column: prefix.length + 1,
    start,
    end: start + 'crate::a::call'.length,
  });
  const fifth = result.meaningfulLines[1]!;
  expect(code.slice(fifth.start, fifth.end)).toBe(prefix + 'crate::a::call(); // x::y\r\n');
});

it.each([28, 29])('returns exactly %i meaningful lines in an active function', (size) => {
  const source = [
    'fn run() {',
    ...Array<string>(size - 2).fill('  work(); // count once'),
    '}',
  ].join('\n');
  expect(read(source).meaningfulLines).toHaveLength(size);
});

it('applies nested cfg predicates before counting handlers, paths and imports', () => {
  const code = [
    '#[cfg(all(feature="orders", any(test, target_os="linux"), not(disabled)))]',
    'pub mod orders {',
    '  #[cfg(feature="secret")] use crate::private::key;',
    '  #[cfg_attr(feature="orders", path="live.rs")] mod active;',
    '  #[cfg(not(feature="orders"))] #[path="old.rs"] mod backup;',
    '  #[cfg(any())] fn hidden() { crate::private::run(); }',
    '  #[cfg(all())] fn valid() { crate::shared::run(); }',
    '  #[cfg_attr(feature="orders", cfg(feature="secret"))] mod hidden { mod inner; }',
    '}',
  ].join('\n');
  const selected = read(code, ['feature=orders', 'target_os=linux']);
  expect(selected.meaningfulLines.map((l) => l.line)).toEqual([1, 2, 4, 7, 9]);
  expect(selected.references.map((r) => r.segments)).toEqual([['crate', 'shared', 'run']]);
  expect(selected.items).toContainEqual(
    expect.objectContaining({ scope: ['orders'], name: 'active', path: 'live.rs' }),
  );
  expect(selected.items.filter((i) => i.inactive).map((i) => [...i.scope, i.name, i.path])).toEqual(
    [
      ['orders', 'backup', 'old.rs'],
      ['orders', 'hidden', 'inner', undefined],
    ],
  );
  const disabled = read(code, ['feature=orders', 'test', 'disabled']);
  expect(disabled.meaningfulLines).toEqual([]);
  expect(disabled.references).toEqual([]);
  expect(disabled.items.map((i) => [i.name, i.inactive])).toEqual([
    ['active', true],
    ['backup', true],
    ['inner', true],
  ]);
});

it('skips inactive statement bodies, test functions, fields and crate-level cfg', () => {
  const code = [
    'struct Row {',
    '  #[cfg(test)] hidden: crate::tests::Row,',
    '  id: u32,',
    '}',
    '#[test] fn test_row() { crate::tests::run(); }',
    'fn run() {',
    '  #[cfg(test)] { use crate::tests::Case; }',
    '  #[cfg(not(test))] crate::shared::run();',
    '}',
  ].join('\n');
  expect(read(code).meaningfulLines.map((l) => l.line)).toEqual([1, 3, 4, 6, 8, 9]);
  expect(read(code, ['test']).references.map((r) => r.segments.join('::'))).toEqual([
    'crate::tests::Row',
    'crate::tests::run',
    'crate::tests::Case',
  ]);
  const disabled = read('#![cfg(test)]\n' + code);
  expect(disabled.references).toEqual([]);
  expect(disabled.meaningfulLines).toEqual([]);
});

it('surfaces macros without expanding them and follows visible paths in their arguments', () => {
  const code = [
    '#[derive(Debug, Clone, serde::Serialize)] pub struct Row;',
    '#[tokio::main]',
    'async fn run() {',
    '  let _ = vec![crate::features::orders::one(), util::expr!()];',
    '  custom!(crate::domain::go());',
    '  include!("missing.rs");',
    '  println!("crate::ignored {}", crate::shared::two());',
    '  stringify!(crate::tokens::nothing);',
    '}',
    'macro_rules! uncalled { () => { crate::ignored::unused() } }',
  ].join('\n');
  expect(
    read(code).references.map((r) => [r.kind, r.segments.join('::'), r.location.line]),
  ).toEqual([
    ['macro', 'serde::Serialize', 1],
    ['macro', 'tokio::main', 2],
    ['path', 'crate::features::orders::one', 4],
    ['macro', 'util::expr', 4],
    ['macro', 'custom', 5],
    ['path', 'crate::domain::go', 5],
    ['macro', 'include', 6],
    ['path', 'crate::shared::two', 7],
  ]);
});

it.each([
  ['fn bad( {', 'backend/syntax'],
  ['/* unterminated', 'backend/syntax'],
  ['#[path="foo"] mod outer {mod inner;}', 'backend/rust-cfg'],
  ['#[cfg(unknown(test))] mod a;', 'backend/rust-cfg'],
  ['#[cfg(not(x,y))] fn bad(){}', 'backend/rust-cfg'],
  ['#[path=concat!("a", ".rs")] mod a;', 'backend/rust-cfg'],
  ['pub(in crate::domain) mod a;', 'backend/rust-visibility'],
])('reports unsupported syntax at the source path for %s', (code, error) => {
  const result = parseRust({ path, source: '// source\n' + code }, new Set());
  expect(result.diagnostics).toContainEqual(
    expect.objectContaining({ file: path, line: 2, code: error }),
  );
});

it('distinguishes standard macros from active local definitions and aliases', () => {
  const code = [
    'macro_rules! println { () => {} }',
    '#[cfg(test)] macro_rules! assert { () => {} }',
    'fn run() { println!(); assert!(true); std::println!("ok"); vec![]; }',
    'use my_crate::build as vec;',
  ].join('\n');
  expect(
    read(code)
      .references.filter((r) => r.kind === 'macro')
      .map((r) => r.segments),
  ).toEqual([['println'], ['vec']]);
});

it('disables whole inline declarations selected by inner attributes', () => {
  const source = [
    'mod demo {',
    '  #![cfg(test)]',
    '  mod extra;',
    '  fn run() { crate::private::test() }',
    '}',
    'fn public() {}',
  ].join('\n');
  const result = read(source);
  expect(result.items.map((i) => [i.name, i.inactive])).toEqual([
    ['extra', true],
    ['public', undefined],
  ]);
  expect(result.references).toEqual([]);
  expect(result.meaningfulLines.map((l) => l.line)).toEqual([6]);
});

it('retains explicit crate roots through grouped aliases, types, macros and paths', () => {
  const source = [
    'use ::{prices::{self as costs, Value}, vendor::Info as Data};',
    'use ::prices::convert as amount;',
    'use ::vendor::*;',
    'extern crate util as helpers;',
    'extern crate self as current;',
    'use crate::internal::{};',
    '#[derive(::serde::Serialize)]',
    'pub struct Body(::vendor::Item);',
    'fn run() { ::prices::convert(); vec![::prices::total()]; ::util::hook!(); }',
    'const _: i32 = 42;',
  ].join('\n');
  const { references, items } = read(source);
  expect(items.map((i) => i.name)).toEqual(['Body', 'run']);
  expect(references.map((r) => [r.segments.join('::'), r.alias, !!r.absolute])).toEqual([
    ['prices', 'costs', true],
    ['prices::Value', undefined, true],
    ['vendor::Info', 'Data', true],
    ['prices::convert', 'amount', true],
    ['vendor::*', undefined, true],
    ['util', 'helpers', true],
    ['crate', 'current', false],
    ['crate::internal', undefined, false],
    ['serde::Serialize', undefined, true],
    ['vendor::Item', undefined, true],
    ['prices::convert', undefined, true],
    ['prices::total', undefined, true],
    ['util::hook', undefined, true],
  ]);
});
