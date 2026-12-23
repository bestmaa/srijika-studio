import { readdir, readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { parseGo, type GoOptions } from '../src/backend/go-syntax.js';

const defaults: GoOptions = { os: 'linux', arch: 'amd64', tags: [], tests: true };
function parse(source: string, options: Partial<GoOptions> = {}, path = 'src/http.go') {
  return parseGo({ source, path }, { ...defaults, ...options });
}
function read(source: string) {
  const result = parse(source);
  expect(result?.diagnostics).toEqual([]);
  return result!;
}

it('extracts single and grouped imports, dot, blank and named aliases with UTF-16 locations', () => {
  const source = [
    '\uFEFF// π',
    'package café',
    'import "fmt"',
    'import (',
    '\t. `example.org/app/shared/money`',
    '\t_ "net/http/pprof"',
    '\tr /* 🚦 */ "example.org/app/fe\\x61t\\165r\\u0065\\U00000073/orders"',
    ')',
    '//go:generate echo "import \\"ignored\\""',
    'const sample = `import "ignored"`',
  ].join('\r\n');
  const tree = read(source);
  expect(tree.name).toBe('café');
  expect(tree.location).toEqual({
    file: 'src/http.go',
    start: source.indexOf('café'),
    end: source.indexOf('café') + 4,
    line: 2,
    column: 9,
  });
  expect(tree.imports.map((i) => [i.specifier, i.alias])).toEqual([
    ['fmt', undefined],
    ['example.org/app/shared/money', '.'],
    ['net/http/pprof', '_'],
    ['example.org/app/features/orders', 'r'],
  ]);
  const location = tree.imports[3]!.location;
  const start = source.indexOf('"example.org');
  expect(location).toEqual({
    file: 'src/http.go',
    start,
    end: source.indexOf('"', start + 1) + 1,
    line: 7,
    column: 13,
  });
});

it('extracts exported declarations for dot-import ambiguity without exposing methods and local names', () => {
  const tree = read(
    [
      'package api',
      'type (Client struct { Field int }; Message = string)',
      'const (A, b = 1, 2; C, D = 3, 4)',
      'var Á, lower, E int',
      'func Serve[T any](v T) T { var Hidden int; return v }',
      'func (c Client) Private() {}',
      'func unexported() {}',
    ].join('\n'),
  );
  expect(tree.exports).toEqual(['Client', 'Message', 'A', 'C', 'D', 'Á', 'E', 'Serve']);
});

it('counts nonblank lines inside raw strings, preserving code adjacent to comments and literal comment syntax', () => {
  const lines = [
    '/* license',
    '//go:build ignored',
    '*/ package main // end',
    '// import "ignored"',
    'var Page = `',
    '// raw',
    '',
    '  /* more */',
    '` /* trailing',
    'comment */',
    'var X = 1 /* 🚦 */',
    '// blank',
    'func f() {}',
  ];
  const tree = read(lines.join('\n'));
  expect(tree.meaningfulLines.map((l) => l.line)).toEqual([3, 5, 6, 8, 9, 11, 13]);
  expect(tree.imports).toEqual([]);
  for (const count of [28, 29]) {
    const source =
      'package main\n' + '// comment\n\nvar _ = 1 /* not counted twice */\n'.repeat(count - 1);
    expect(read(source).meaningfulLines).toHaveLength(count);
  }
});

it('allows Go semicolon insertion after predeclared identifiers and comments only at line boundaries', () => {
  const source =
    'package main\nconst X = true\nvar B = false /* comment */\nvar C = nil\nfunc f() { switch B { case true: return false\ncase false: return true } }';
  expect(read(source).exports).toEqual(['X', 'B', 'C']);
  expect(parse(source.replace('false\ncase', 'false case'))?.diagnostics.length).toBeGreaterThan(0);
});

it.each(['\n', '\r\n'])(
  'inserts semicolons before pointer assignments and keeps original offsets (%j)',
  (newline) => {
    const source = [
      'package main',
      'import "fmt"',
      'func main() {',
      '  x, y := true, false',
      '  p := &y',
      '  x = false',
      '  *p = true',
      '  fmt.Println(x, y)',
      '  p = nil',
      '  fmt.Println(p)',
      '}',
    ].join(newline);
    expect(read(source).meaningfulLines[7]).toMatchObject({
      start: source.indexOf('  fmt'),
      line: 8,
    });
    const invalid = source.replace('true' + newline + '  fmt', 'true fmt');
    expect(parse(invalid)?.diagnostics[0]?.code).toBe('backend/syntax');
  },
);

it('keeps literal paths, aliases, comments and similar identifiers intact around assignments', () => {
  const source = [
    'package flags',
    'import trueFlag "example.org/true/false/nil"',
    'const Truth = "true /* nil */ false"',
    'func Ready() {',
    '  flag := false /* false */',
    '  trueFlag.Set(&flag)',
    '  flag = true // false',
    '  trueFlag.Set(&flag)',
    '}',
  ].join('\n');
  const result = read(source);
  expect(result.imports).toMatchObject([
    { alias: 'trueFlag', specifier: 'example.org/true/false/nil' },
  ]);
  expect(result.exports).toEqual(['Truth', 'Ready']);
});

it('keeps unbound ranges over integers and collections with the original source positions', () => {
  const source = [
    'package data',
    'import "fmt"',
    'func Poll(xs []int) {',
    '  for /* 🚦 */ range 40 {',
    '    first, ok := next()',
    '    if ok { fmt.Println(first) }',
    '  }',
    '  for // optional index',
    '    range',
    '    /* note */ xs { fmt.Println("for range") }',
    '  for i := range 10 { fmt.Println(i) }',
    '}',
  ].join('\r\n');
  const result = read(source);
  expect(result.exports).toEqual(['Poll']);
  expect(result.imports[0]?.specifier).toBe('fmt');
  expect(result.meaningfulLines[8]).toMatchObject({ line: 9, start: source.indexOf('    range') });
  const invalid = source.replace('"for range"', '"\\q"');
  const start = invalid.indexOf('"\\q"');
  expect(parse(invalid)?.diagnostics).toContainEqual(
    expect.objectContaining({ line: 10, column: 33, start, end: start + 4 }),
  );
});

it.each(['x.Items', 'x.Items[0]', 'x.Items()', 'x.Items[0].Entries', 'get().Items'])(
  'checks a bare range over %s before an ordinary loop body',
  (expression) => {
    const source = 'package p\nfunc Poll() { for range ' + expression + ' { take() } }';
    expect(read(source).exports).toEqual(['Poll']);
  },
);

it('still rejects malformed range clauses and errors in the loop body', () => {
  for (const loop of [
    'for range {}',
    'for range 40;; {}',
    'for range x.Items;; {}',
    'for range x.Items { broken := }',
    'for range x.Items[0] + {}',
    'for range x.Items = y {}',
    'for range /* missing */ {}',
    'for count range 40 {}',
    'for range range 40 {}',
    'for range 40 50 {}',
    'for range 40 { bad := }',
    'for range 40 {',
  ]) {
    const result = parse('package p\nfunc f() { ' + loop + ' }');
    expect(result?.diagnostics.length, loop).toBeGreaterThan(0);
  }
});

it('validates numeric and quoted escapes without interpreting literals as paths', () => {
  const source = [
    'package p',
    'import "caf\\xc3\\xa9"',
    'const Text = "\\t\\U0001f680\\n\\"\\""',
    "const Letter = '\\u03b2'",
    "const Byte = '\\377'",
    "const Quote = '\\''",
  ].join('\n');
  expect(read(source).imports[0]?.specifier).toBe('café');
});

it('reports invalid declarations and import paths, including malformed and unsafe escapes', () => {
  for (const source of [
    'import "log"',
    'package _',
    'package 🍂',
    'package p; x++',
    'package p\nvar x =',
    'package p\n/* unterminated',
    'package p\n/*/',
    'package p\nconst x = "bad\\q"',
    'package p\nconst x = "\\U00110000"',
    "package p\nconst x = 'xy'",
    'package p\nfunc f( {',
    'package p\nimport if "x"',
    'package p\nimport name\n"f"',
    'package p\nimport ("fmt" "log")',
    'package p\nvar x=1\nimport "log"',
    ...[
      '""',
      '"a b"',
      '"a\\x20b"',
      '"\\q"',
      '"\\U00110000"',
      '"\\400"',
      '"\\uD800"',
      '"a%b"',
      '"unfinished',
    ].map((literal) => 'package p\nimport ' + literal),
  ]) {
    expect(parse(source)?.diagnostics[0]?.code, source).toBe('backend/syntax');
  }
});

it('applies explicit build tags with precedence, negation, compatibility tags and compiler flags', () => {
  function selected(condition: string, options: Partial<GoOptions> = {}) {
    return parse('//go:build ' + condition + '\n\npackage p', options)?.name;
  }
  expect(selected('linux || windows && extra')).toBe('p');
  expect(selected('(linux || windows) && extra')).toBeUndefined();
  expect(selected('unix && amd64 && !(pro || windows)')).toBe('p');
  expect(selected('linux && (pro || windows)', { tags: ['pro'] })).toBe('p');
  expect(selected('test || cgo || go1.25 || amd64.v3')).toBeUndefined();
  expect(selected('go1.25 && amd64.v3', { tags: ['go1.25', 'amd64.v3'] })).toBe('p');
  expect(selected('wasm && !unix', { os: 'js', arch: 'wasm' })).toBe('p');
  expect(selected('ios && darwin', { os: 'ios' })).toBe('p');
  expect(selected('solaris && unix', { os: 'illumos' })).toBe('p');
  expect(parse('//go:build !linux\nnot Go')).toBeUndefined();
  expect(read('//go:builder windows\npackage p').name).toBe('p');
  expect(read('/*\n//go:build windows\n*/\npackage p').name).toBe('p');
  expect(parse('/* license */\n//go:build windows\npackage p')).toBeUndefined();
});

it('supports legacy constraints separated by a blank line while preferring modern directives', () => {
  const source = '// +build linux,pro windows\n//+build !arm64\n\npackage p';
  expect(parse(source)).toBeUndefined();
  expect(parse(source, { tags: ['pro'] })?.name).toBe('p');
  expect(parse(source, { os: 'windows' })?.name).toBe('p');
  expect(parse(source, { os: 'windows', arch: 'arm64' })).toBeUndefined();
  expect(read('//go:build linux\n' + source).name).toBe('p');
  expect(read('// +build windows\npackage p').name).toBe('p');
});

it('reports malformed and duplicate build directives even in short-circuited expressions', () => {
  for (const text of [
    '',
    'linux || ()',
    'windows && !!linux',
    'a-b',
    '(a',
    'a b',
    'a &&',
    '('.repeat(200) + 'a' + ')'.repeat(200),
  ]) {
    expect(parse('// license\n//go:build ' + text + '\n\npackage p')?.diagnostics[0]).toMatchObject(
      { code: 'backend/syntax', line: 2 },
    );
  }
  expect(parse('//go:build windows\n//go:build linux\npackage p')?.diagnostics[0]?.line).toBe(2);
  expect(parse('package p\n//go:build windows')?.diagnostics[0]?.line).toBe(2);
  expect(parse('// +build !!oops\n\npackage p')?.diagnostics[0]?.line).toBe(1);
});

it('selects suffixes and test packages independently of host platform and implicit cgo', () => {
  for (const path of [
    'f_linux_amd64.go',
    'f_linux_test.go',
    'f_amd64_test.go',
    'windows.go',
    'windows_amd64.go',
    'f.go',
  ]) {
    expect(parse('package p', {}, path)?.name, path).toBe('p');
  }
  for (const path of [
    'f_windows_amd64.go',
    'f_linux_arm64_test.go',
    'f_windows.go',
    'f_windows.gen.go',
    '.temp.go',
    '_ignored.go',
    'f.go.txt',
  ]) {
    expect(parse('bad source', {}, path), path).toBeUndefined();
  }
  expect(parse('package p', { os: 'android' }, 'f_linux.go')?.name).toBe('p');
  expect(parse('package p_test', { tests: false }, 'f_linux_amd64_test.go')).toBeUndefined();
  expect(parse('package p\nimport "C"')).toBeUndefined();
  expect(parse('package p\nimport "C"', { tags: ['cgo'] })?.imports[0]?.specifier).toBe('C');
});

it('reads every Orders Go prototype source and test without a Go toolchain', async () => {
  const root = new URL('../../../examples/go-prototype/', import.meta.url);
  const files = (await readdir(root)).filter((name) => name.endsWith('.go'));
  expect(files.some((path) => path.endsWith('_test.go'))).toBe(true);
  await Promise.all(
    files.map(async (path) => {
      const result = parse(await readFile(new URL(path, root), 'utf8'), {}, path);
      expect(result?.diagnostics, path).toEqual([]);
      expect(result?.name, path).toBe('main');
    }),
  );
});
