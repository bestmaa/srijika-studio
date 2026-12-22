import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { expect, it, onTestFinished, vi } from 'vitest';
import { runSrijikaCli } from '../src/cli.js';

async function setup(...options: string[]) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'typed-dashboards-')));
  onTestFinished(() => rm(base, { recursive: true, force: true }));
  const root = join(base, 'shop');
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  const create = (path: string, ...args: string[]) =>
    runSrijikaCli(['backend', 'workspace', 'create', path, ...args]);
  expect(await create(root, ...options)).toBe(0);
  const read = (name: string) => readFile(join(root, name), 'utf8');
  const report = () => JSON.parse(String(log.mock.lastCall?.[0])) as unknown;
  return { root, base, read, create, report };
}

it('retains typed admin sources and custom edits when adding a second dashboard and replaying the choice', async () => {
  const { root, base, read, create } = await setup(
    '--strict',
    '--target',
    'typescript',
    '--mode',
    'hybrid',
    '--apps',
    'admin',
    '--database',
    'sqlite',
  );
  const customize = join('apps', 'admin', 'components', 'Customize.tsx');
  const original = await read(customize);
  const edited = original.replace('return null;', 'return <p>Store support</p>;');
  expect(edited).not.toBe(original);
  await writeFile(join(root, customize), edited);
  const add = (id: string) => runSrijikaCli(['backend', 'workspace', 'add', root, '--app', id]);
  expect(await add('seller')).toBe(0);
  await expect(add('admin')).rejects.toThrow(/duplicate/);
  expect(await read(customize)).toBe(edited);
  const choice = 'srijika.backend.json';
  expect(JSON.parse(await read(choice))).toMatchObject({ strict: true, apps: ['admin', 'seller'] });
  const copy = join(base, 'copy');
  expect(await create(copy, '--config', join(root, choice))).toBe(0);
  expect(await readFile(join(copy, customize), 'utf8')).toBe(original);
  for (const id of ['admin', 'seller']) {
    const path = 'apps/' + id + '/';
    expect(JSON.parse(await read(path + 'tsconfig.json'))).toMatchObject({
      compilerOptions: {
        strict: true,
        allowJs: false,
        exactOptionalPropertyTypes: true,
        noUncheckedIndexedAccess: true,
      },
    });
    expect(JSON.parse(await read(path + 'package.json'))).toMatchObject({
      scripts: { typecheck: 'tsc --noEmit' },
      dependencies: { '@workspace/api-client': 'workspace:*' },
    });
    const files = await readdir(join(root, path), { recursive: true });
    expect(files.filter((name) => /\.[cm]?jsx?$/u.test(name))).toEqual([]);
    for (const file of files.filter((name) => /\.tsx?$/u.test(name))) {
      const source = await read(path + file);
      expect(source).not.toMatch(/@ts-(?:ignore|nocheck)/u);
      const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
      const visit = (node: ts.Node): boolean =>
        node.kind === ts.SyntaxKind.AnyKeyword || !!ts.forEachChild(node, visit);
      expect(visit(tree), file).toBe(false);
      const expected = join(path, file) === customize ? original : source;
      expect(await readFile(join(copy, path, file), 'utf8')).toBe(expected);
    }
  }
  expect(await read('apps/admin/lib/contracts.ts')).toContain('Resources');
  expect(await read('apps/seller/app/page.tsx')).toContain('client.orders.list()');
}, 30000);

it('keeps headless and JavaScript selections available with custom hosts', async () => {
  const { root, read, report } = await setup(
    '--target',
    'typescript',
    '--adapter',
    'custom',
    '--apps',
    'seller',
  );
  expect(await read('apps/seller/app/page.jsx')).toContain('client.orders.list()');
  expect(await runSrijikaCli(['workspace', 'check', root])).toBe(0);
  expect(await runSrijikaCli(['workspace', 'check', root, '--strict', '--json'])).toBe(1);
  expect(report()).toMatchObject({
    passed: false,
    layers: expect.arrayContaining([
      expect.objectContaining({ app: 'seller', status: 'missing' }),
    ]) as unknown,
  });
  const direct = await setup('--strict', '--target', 'typescript', '--adapter', 'none');
  expect(await readdir(join(direct.root, 'apps'))).toEqual(['api']);
  expect(await direct.read('apps/api/direct.ts')).toContain('openService');
}, 30000);

it('supports native strict admin templates and stops on a cross-app import before running compilers', async () => {
  const { root, read, report } = await setup(
    '--strict',
    '--target',
    'go',
    '--apps',
    'admin,seller',
  );
  expect(await read('apps/admin/app/team-access/page.tsx')).toContain('Team access');
  await writeFile(join(root, 'apps/seller/app/private.ts'), "import '../../admin/lib/mode';\n");
  expect(await runSrijikaCli(['workspace', 'check', root, '--strict', '--json'])).toBe(1);
  expect(report()).toMatchObject({
    passed: false,
    layers: [
      { status: 'failed', details: [expect.stringContaining('shared code')] },
      { status: 'skipped' },
    ],
  });
}, 30000);
