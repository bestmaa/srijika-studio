import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { readGoWorkspace } from '../src/backend/go-workspace.js';
import { SrijikaProjectFileSystem } from '../src/project-filesystem.js';

async function project(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'go-workspace-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const fs = await SrijikaProjectFileSystem.open(root);
  async function write(file: string, source: string) {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), source);
  }
  await Promise.all(Object.entries(files).map(([file, source]) => write(file, source)));
  return { root, write, read: () => readGoWorkspace(fs) };
}

it('reports changes at the project root without treating it as a file', async () => {
  const { root } = await project({});
  const fs = await SrijikaProjectFileSystem.open(root);
  const inspect = fs.inspectDirectory.bind(fs);
  vi.spyOn(fs, 'inspectDirectory').mockImplementationOnce(async (path) => {
    const stat = await inspect(path);
    stat.mtimeMs -= 1000;
    return stat;
  });
  await expect(fs.readDirectory('.')).rejects.toThrow(
    'The project root changed while Srijika was scanning it.',
  );
  await expect(fs.readText('.', 1024)).rejects.toThrow(/non-root path/);
});

const app = 'module shop.test/app\n';
const lib = 'module shop.test/lib\n';
const local = (...directories: string[]) => ({ kind: 'local', directories });

it('discovers package files and tests without running generation or following nested modules', async () => {
  const { root, read, write } = await project({
    'main.go': '//go:generate touch executed\npackage main',
    'src/main_test.go': 'package main_test',
    'src/shared/tax/tax.go': '//go:build custom\npackage tax',
    'misc/go.mod': 'invalid',
    'misc/foreign.go': '',
    '_scratch/foo.go': '',
    '.srijika/generated/main.go': '',
    'testdata/sample.go': '',
    'vendor/third.party/main.go': '',
    'node_modules/other/sample.go': '',
    'src/.hidden.go': '',
    '_dead.go': '',
    'src/readme.md': '',
  });
  const plain = await read();
  expect(plain.sources.map(({ path }) => path)).toEqual([
    'main.go',
    'src/main_test.go',
    'src/shared/tax/tax.go',
  ]);
  expect(plain.importPath('main.go')).toBeUndefined();
  await write('go.mod', app + 'go 1.26\ntoolchain go1.99.0\nrequire router.test/framework v1.2.3');
  const ws = await read();
  expect(ws.sources).toEqual(plain.sources);
  expect(ws.diagnostics).toEqual([]);
  expect(ws.root('main.go')).toBe('');
  expect(ws.importPath('main.go')).toBe('shop.test/app');
  expect(ws.importPath('src/shared/tax/tax.go')).toBe('shop.test/app/src/shared/tax');
  expect(ws.resolve('main.go', 'shop.test/app')).toEqual(local(''));
  expect(ws.resolve('main.go', 'shop.test/app/missing')).toEqual(local('missing'));
  for (const name of ['net/http', 'shop.test/app2', 'router.test/framework'])
    expect(ws.resolve('main.go', name)).toEqual({ kind: 'external' });
  expect(existsSync(join(root, 'executed'))).toBe(false);
  expect(existsSync(join(root, 'go.sum'))).toBe(false);
});

it('prefers workspace replacements over member overrides and preserves import identities', async () => {
  const { read } = await project({
    'go.work': [
      'go 1.26',
      'use (',
      '  "./api folder" // primary',
      '  ./jobs',
      ')',
      'replace (',
      '  shop.test/lib => ./shared',
      '  old.test/api => "./api folder"',
      '  third.test/a v1.0.1 => new.test/b v1.0.1',
      ')',
    ].join('\r\n'),
    'go.mod': 'not a selected module',
    'main.go': '',
    'api folder/go.mod':
      app + 'replace shop.test/lib => ../missing\nreplace third.test/a v1.0.1 => ./other',
    'api folder/main.go': 'package main',
    'jobs/go.mod': 'module shop.test/jobs\nreplace shop.test/lib v0.1.2 => ../unused',
    'jobs/main.go': 'package main',
    'shared/go.mod': 'module fork.test/lib\nreplace missing.test/lib => ../ignored',
    'shared/internal/price/price.go': 'package price',
  });
  const ws = await read();
  expect(ws.diagnostics).toEqual([]);
  expect(ws.sources.map(({ path }) => path)).toEqual([
    'api folder/main.go',
    'jobs/main.go',
    'shared/internal/price/price.go',
  ]);
  expect(ws.root('api folder/main.go')).toBe('api folder');
  expect(ws.importPath('api folder/main.go')).toBe('shop.test/app');
  expect(ws.importPath('shared/internal/price/price.go')).toBe('shop.test/lib/internal/price');
  for (const file of ['api folder/main.go', 'jobs/main.go']) {
    expect(ws.resolve(file, 'shop.test/lib/internal/price')).toEqual(
      local('shared/internal/price'),
    );
    expect(ws.resolve(file, 'old.test/api')).toEqual(local('api folder'));
    expect(ws.resolve(file, 'third.test/a')).toEqual({ kind: 'external' });
    expect(ws.resolve(file, 'missing.test/lib')).toEqual({ kind: 'external' });
  }
});

it('keeps active workspace members when another module redirects a published version', async () => {
  const { read } = await project({
    'go.work': 'use .\nuse ./lib',
    'go.mod': app + 'replace shop.test/lib v1.2.3 => ./old',
    'lib/go.mod': lib,
    'lib/lib.go': 'package lib',
    'main.go': 'package main',
  });
  const ws = await read();
  expect(ws.diagnostics).toEqual([]);
  expect(ws.resolve('main.go', 'shop.test/lib')).toEqual(local('lib'));
});

it('uses member-relative paths, excludes nested package aliases and keeps overlapping candidates', async () => {
  const { read } = await project({
    'go.work': 'use .\nuse ./tools\nuse ./plugins/tax',
    'go.mod': app + 'replace shop.test/lib => ./money',
    'tools/go.mod': 'module shop.test/tool\nreplace shop.test/lib => ../money',
    'tools/main.go': 'package main',
    'money/go.mod': lib,
    'money/go.go': 'package money',
    'plugins/tax/go.mod': 'module shop.test/app/tax',
    'plugins/tax/value/value.go': 'package value',
    'tax/value/value.go': 'package value',
    'src/main.go': 'package main',
  });
  const ws = await read();
  expect(ws.diagnostics).toEqual([]);
  expect(ws.resolve('src/main.go', 'shop.test/lib')).toEqual(local('money'));
  expect(ws.resolve('src/main.go', 'shop.test/app/tools')).toEqual(local());
  expect(ws.resolve('src/main.go', 'shop.test/tool')).toEqual(local('tools'));
  expect(ws.resolve('src/main.go', 'shop.test/app/tax/value')).toEqual(
    local('plugins/tax/value', 'tax/value'),
  );
  expect(ws.resolve('src/main.go', 'shop.test/app/tax/absent')).toEqual(
    local('plugins/tax/absent'),
  );
});

it('reports conflicts with exact manifest locations instead of guessing a version or reading remote packages', async () => {
  const mod = lib + 'replace (\r\n  money.test/data v1.1.1 => ../second\r\n)';
  const { read, write } = await project({
    'go.work': 'use ./a\nuse ./b',
    'a/go.mod': app + 'replace money.test/data => ../first',
    'a/main.go': 'package main',
    'b/go.mod': mod,
    'first/go.mod': 'module original.test/data',
    'first/main.go': 'package data',
    'second/go.mod': 'module alternate.test/data',
    'second/main.go': 'package data',
  });
  const ws = await read();
  const start = mod.indexOf('money.test/data');
  expect(ws.diagnostics).toMatchObject([
    {
      file: 'b/go.mod',
      line: 3,
      column: 3,
      start,
      end: start + 'money.test/data'.length,
      code: 'backend/ambiguous',
    },
  ]);
  expect(ws.resolve('a/main.go', 'money.test/data')).toEqual({
    kind: 'ambiguous',
    directories: ['first', 'second'],
  });
  await write('b/go.mod', lib + 'replace money.test/data => external.test/data v1.0.0');
  expect((await read()).resolve('a/main.go', 'money.test/data')).toEqual({
    kind: 'ambiguous',
    directories: ['first'],
  });
  await write('b/go.mod', app);
  expect((await read()).resolve('a/main.go', 'shop.test/app')).toEqual({
    kind: 'ambiguous',
    directories: ['a', 'b'],
  });
});

it.each([
  ['go.work', 'use ../outside', /inside the workspace/],
  ['go.work', 'use /absolute', /relative Go directory/],
  ['go.work', 'use "./vendor/x"', /ignored trees/],
  ['go.work', 'use ./missing', /Missing local Go manifest/],
  ['go.work', 'use (', /go.work:1/],
  ['go.mod', app + 'replace x.test/lib => ../outside', /inside the workspace/],
  ['go.mod', app + 'replace x.test/lib => ./absent', /Missing local Go manifest/],
  ['go.mod', app + 'replace x.test/lib => unversioned', /go.mod:2/],
  ['go.mod', app + 'replace x.test/lib => "./unterminated', /go.mod:2/],
  ['go.mod', app + 'replace x.test/lib => ./foo\\\\bar', /relative Go directory/],
  ['go.mod', app + 'module another.test/module', /go.mod:2/],
  ['go.mod', 'go 1.26', /Missing Go module/],
] as const)('rejects unsupported %s directives safely: %s', async (file, source, error) => {
  const { read } = await project({ [file]: source });
  await expect(read()).rejects.toThrow(error);
});

it.skipIf(process.platform === 'win32')(
  'refuses linked manifests, modules and source files',
  async () => {
    const { root, read, write } = await project({
      'go.mod': app + 'replace shop.test/lib => ./linked',
      'money/go.mod': lib,
      'money/first.go': 'package first',
    });
    await symlink('money', join(root, 'linked'));
    await expect(read()).rejects.toThrow(/symbolic link/);
    await rm(join(root, 'linked'));
    await write('go.mod', app);
    await symlink('money/first.go', join(root, 'first.go'));
    await expect(read()).rejects.toThrow(/symbolic link/);
    await rm(join(root, 'first.go'));
    await symlink('money/go.mod', join(root, 'go.work'));
    await expect(read()).rejects.toThrow(/symbolic link/);
  },
);

it('bounds individual and aggregate reads and limits the number of module roots', async () => {
  const large = ' '.repeat(256 * 1024);
  const { read, write } = await project({ 'go.work': large + '!' });
  await expect(read()).rejects.toThrow(/262144-byte read limit/);
  await write('go.work', Array.from({ length: 129 }, (_, i) => 'use ./mod' + i).join('\n'));
  await expect(read()).rejects.toThrow(/128-module limit/);
  await write('go.work', 'use .');
  await write('go.mod', app);
  await write('main.go', large + '!');
  await expect(read()).rejects.toThrow(/262144-byte read limit/);
  await write('main.go', large);
  await Promise.all(Array.from({ length: 63 }, (_, i) => write('part' + i + '.go', large)));
  await expect(read()).rejects.toThrow(/16 MiB scan limit/);
});
