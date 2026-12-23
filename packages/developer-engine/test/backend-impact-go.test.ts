import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { goImpact } from '../src/backend/impact-go.js';
import { goModules } from '../src/backend/modules/native-go.js';
import { SrijikaProjectFileSystem } from '../src/project-filesystem.js';

async function project(files: Record<string, string> = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'go-impact-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const fs = await SrijikaProjectFileSystem.open(root);
  async function write(file: string, text: string) {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), text);
  }
  await Promise.all(Object.entries(files).map(([path, text]) => write(path, text)));
  return { root, write, scan: () => goImpact(fs) };
}

const cancel = 'src/features/orders/operations/cancel/';
const mod = 'module shop.test/app\n';

it('follows private packages and same-package helpers from active Go tests', async () => {
  const { scan } = await project({
    'go.mod': mod,
    [cancel + 'cancel.go']:
      'package cancel\r\nimport /* 🍊 */ cost "shop.test/app/' +
      cancel +
      'parts"\r\nfunc Cancel() int { return finish(cost.Value) }',
    [cancel + 'finish.go']: 'package cancel\nfunc finish(v int) int { return v }',
    [cancel + 'parts/cost.go']: 'package parts\nconst Value = 1',
    [cancel + 'parts/cost_windows.go']: 'package parts\nconst Other = 2',
    [cancel + 'cancel_test.go']: [
      'package cancel',
      'import unit "testing"',
      '// func TestIgnored(*unit.T) {}',
      'func TestCancel(t *unit.T) { Cancel() }',
      'func Testimony() {}',
      'func BenchmarkCancel(*unit.B) {}',
      'func FuzzCancel(f *unit.F) {}',
      'func TestMain(m *unit.M) { m.Run() }',
      'func ExampleCancel() {',
      '  println(Cancel())',
      '  // Output: 1',
      '}',
      'func ExampleWithoutOutput() {}',
      'type helper struct{}',
      'func (helper) TestMethod(*unit.T) {}',
    ].join('\r\n'),
    [cancel + 'public_test.go']:
      'package cancel_test\nimport ("testing"; . "shop.test/app/' +
      cancel.slice(0, -1) +
      '")\nfunc TestPublic(*testing.T) { Cancel() }',
  });
  const result = await scan();
  const files = new Map(result.files.map((file) => [file.path.slice(cancel.length), file]));
  expect([...files.keys()]).toEqual([
    'cancel.go',
    'cancel_test.go',
    'finish.go',
    'parts/cost.go',
    'public_test.go',
  ]);
  expect(files.get('cancel.go')?.imports).toEqual([
    { path: cancel + 'parts/cost.go', line: 2, column: 22, reason: 'Go package import' },
    { path: cancel + 'finish.go', line: 1, column: 9, reason: 'Compiled in the same package' },
  ]);
  expect(files.get('finish.go')?.imports[0]?.path).toBe(cancel + 'cancel.go');
  expect(files.get('cancel_test.go')?.tests).toEqual([
    { name: 'TestCancel', line: 4, column: 6 },
    { name: 'BenchmarkCancel', line: 6, column: 6 },
    { name: 'FuzzCancel', line: 7, column: 6 },
    { name: 'ExampleCancel', line: 9, column: 6 },
  ]);
  expect(files.get('public_test.go')?.tests).toEqual([{ name: 'TestPublic', line: 3, column: 6 }]);
  for (const path of ['cancel_test.go', 'public_test.go']) {
    expect(files.get(path)?.imports.map((ref) => ref.path)).toEqual([
      cancel + 'cancel.go',
      cancel + 'finish.go',
    ]);
  }
  expect(await scan()).toEqual(result);
});

it('traces external tests through shared test helpers without pulling tests into production', async () => {
  const { scan } = await project({
    'go.mod': mod,
    'shop.go': 'package shop\nfunc Price() int { return 1 }',
    'helper_test.go':
      'package shop_test\nimport "shop.test/app"\nfunc price() int { return shop.Price() }',
    'shop_test.go':
      'package shop_test\nimport "testing"\nfunc TestPrice(t *testing.T) { if price() != 1 { t.Fail() } }',
  });
  const { files } = await scan();
  expect(files.find((f) => f.path === 'shop_test.go')?.imports).toEqual([
    { path: 'helper_test.go', line: 1, column: 9, reason: 'Compiled in the same test package' },
  ]);
  expect(files.find((f) => f.path === 'helper_test.go')?.imports).toContainEqual({
    path: 'shop.go',
    line: 2,
    column: 8,
    reason: 'Go package import',
  });
  expect(files.find((f) => f.path === 'shop.go')?.imports).toEqual([]);
});

it('distinguishes unresolved and ambiguous local dependencies without reporting external libraries', async () => {
  const { scan } = await project({
    'go.mod':
      mod + 'replace tools.test/common => ./lib\nreplace tools.test/common v1.0.0 => ./legacy\n',
    'main.go': [
      'package main',
      'import (',
      '  _ "tools.test/common"',
      '  _ "shop.test/app/missing"',
      '  _ "net/http"',
      '  _ "srijika.local/service/model"',
      '  _ "example.dev/other"',
      ')',
    ].join('\n'),
    'lib/go.mod': 'module tools.test/common\n',
    'lib/layout.go': 'package layout',
    'legacy/go.mod': 'module tools.test/common\n',
    'legacy/layout.go': 'package layout',
    '.srijika/generated/backend/go/model.go': 'invalid',
    'broken.go': 'package main\nimport "unfinished',
  });
  const { files } = await scan();
  expect(files.find((f) => f.path === 'main.go')?.imports.filter((ref) => !ref.path)).toEqual([
    { reason: 'Ambiguous Go package import', line: 3, column: 5 },
    { reason: 'Unresolved Go package import', line: 4, column: 5 },
  ]);
  expect(files.find((f) => f.path === 'broken.go')?.imports[0]).toMatchObject({
    reason: 'Go syntax limits dependency analysis',
    line: 2,
  });
  expect(files.some((f) => f.path.startsWith('.srijika/'))).toBe(false);
});

it('hashes the exact workspace, active module manifests and build options used for the graph', async () => {
  const inputs = {
    'go.work': 'go 1.25\nuse ./api\nuse ./lib\n',
    'api/go.mod': mod,
    'lib/go.mod': 'module shop.test/lib\n',
    'srijika.go.json': '{"version":1,"tests":false,"tags":["invoice"],"checkPackages":["api"]}\n',
  };
  const { scan, write } = await project({
    ...inputs,
    'api/main.go': 'package main\nimport _ "shop.test/lib"',
    'api/main_test.go': 'package main',
    'lib/lib.go': '//go:build invoice\n\npackage lib',
    'outside/go.mod': 'ignored',
  });
  const first = await scan();
  expect(first.inputs).toEqual(
    Object.entries(inputs)
      .map(([path, text]) => path + ':' + createHash('sha256').update(text).digest('hex'))
      .sort(),
  );
  expect(first.files.map((f) => f.path)).toEqual(['api/main.go', 'lib/lib.go']);
  expect(first.files[0]?.imports[0]?.path).toBe('lib/lib.go');
  await write('lib/go.mod', inputs['lib/go.mod'] + '// updated\n');
  expect((await scan()).inputs).not.toEqual(first.inputs);
  await write('srijika.go.json', '{"version":1}');
  const second = await scan();
  expect(second.files.map((f) => f.path)).toEqual(['api/main.go', 'api/main_test.go']);
  expect(second.files[0]?.imports[0]?.reason).toMatch(/Unresolved/);
});

it('indexes real Orders and all native module templates without importing generated code or runtime dependencies', async () => {
  const { root, scan, write } = await project();
  const example = new URL('../../../examples/go-postgres/', import.meta.url);
  await Promise.all(
    ['go.mod', 'src', 'cmd'].map((path) =>
      cp(new URL(path, example), join(root, path), { recursive: true }),
    ),
  );
  const modules = Object.entries(goModules).flatMap(([name, files]) =>
    Object.entries(files).map(([path, source]) => ({
      path: 'src/shared/modules/' + name.replace('-', '_') + '/' + path,
      source,
    })),
  );
  await Promise.all(modules.map(({ path, source }) => write(path, source)));
  const { files } = await scan();
  const paths = new Set(files.map((f) => f.path));
  for (const { path } of modules) expect(paths.has(path), path).toBe(true);
  for (const file of files) {
    for (const ref of file.imports)
      expect(ref.path && paths.has(ref.path), file.path + ' ' + ref.reason).toBe(true);
  }
  expect(
    files.find((f) => f.path === cancel + 'cancel.go')?.imports.map((ref) => ref.path),
  ).toContain('src/shared/shipping/quote.go');
});

it('keeps package dependencies linear for many files and tests', async () => {
  const { scan } = await project(
    Object.fromEntries(
      Array.from(
        { length: 48 },
        (_, i) =>
          [
            ['p' + i + '.go', 'package p'],
            [
              'p' + i + '_test.go',
              'package p\nimport "testing"\nfunc TestCase' + i + '(*testing.T) {}',
            ],
          ] as const,
      ).flat(),
    ),
  );
  const { files } = await scan();
  expect(files).toHaveLength(96);
  const edges = files.flatMap((f) => f.imports);
  expect(edges.length).toBeLessThan(3 * files.length);
  expect(files.filter((f) => f.tests?.length && f.imports.length)).toHaveLength(48);
});

it('rejects replacements and linked paths outside the selected API', async () => {
  const { root, scan, write } = await project({
    'go.mod': mod + 'replace shop.test/lib => ../lib\n',
    'main.go': 'package main',
  });
  await expect(scan()).rejects.toThrow(/inside the workspace/);
  await write('go.mod', mod);
  const neighbor = await project();
  await symlink(neighbor.root, join(root, 'linked'), 'junction');
  await expect(scan()).rejects.toThrow(/symbolic link/);
});
