import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';

const projects: string[] = [];
afterEach(async () => {
  await Promise.all(projects.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function project(sources: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'architecture-only-')));
  projects.push(root);
  for (const [path, text] of Object.entries(sources)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

it('checks root scripts, reports only facts and never interprets managed configuration', async () => {
  const root = await project({
    'routes.mts': "import './src/shared/http/index.cjs';",
    'server.mjs': "import './routes.mjs';",
    'src/shared/http/index.cts': "export const data = 'private implementation';",
    'src/features/orders/orders.resource.ts': 'export default makeResource();',
    'srijika.gateways.json': 'invalid',
    '.srijika/generated/long.ts': 'call();\n'.repeat(29),
    'node_modules/dependency/broken.ts': 'const =',
    'src/node_modules/dependency/broken.ts': 'const =',
  });
  const result = await inspectBackendArchitecture(root);
  expect(result.files.map((f) => f.path)).toEqual([
    'routes.mts',
    'server.mjs',
    'src/features/orders/orders.resource.ts',
    'src/shared/http/index.cts',
  ]);
  expect(result.dependencies.map((edge) => edge.target)).toEqual([
    { kind: 'local', path: 'src/shared/http/index.cts' },
    { kind: 'local', path: 'routes.mts' },
  ]);
  expect(result.diagnostics).toEqual([]);
  expect(JSON.stringify(result)).not.toContain('private implementation');
  expect(await inspectBackendArchitecture(root)).toEqual(result);
});

it('rejects uncertain imports, untraceable loaders and unsupported sources explicitly', async () => {
  const root = await project({
    'src/http.js': 'export {}',
    'src/http.ts': 'export {}',
    'src/server.ts': [
      '/// <reference path="./types.d.ts" />',
      "import './http';",
      "import './unknown';",
      "require.resolve('./http');",
      "module.require('./http');",
      "import.meta.glob('./**.ts');",
      'require(process.argv[1]);',
    ].join('\n'),
    'src/worker.py': 'pass',
  });
  const { diagnostics } = await inspectBackendArchitecture(root);
  expect(diagnostics.map((d) => [d.line, d.code])).toEqual([
    [1, 'backend/unsupported'],
    [2, 'backend/ambiguous'],
    [3, 'backend/unresolved'],
    [4, 'backend/unsupported'],
    [5, 'backend/unsupported'],
    [6, 'backend/unsupported'],
    [7, 'backend/unsupported'],
    [1, 'backend/unsupported'],
  ]);
});

it('keeps root scripts separate from feature internals and rejects imports outside the package', async () => {
  const root = await project({
    'server.cjs': "require('./src/features/orders/private.cjs');\nrequire('../other.cjs');",
    'src/features/orders/private.cjs': "require('../../../server.cjs');",
  });
  const { diagnostics } = await inspectBackendArchitecture(root);
  expect(diagnostics.map((d) => [d.file, d.line, d.code])).toEqual([
    ['server.cjs', 1, 'backend/import'],
    ['server.cjs', 2, 'backend/import'],
    ['src/features/orders/private.cjs', 1, 'backend/import'],
  ]);
});

it('bounds every entry source read even without a manifest', async () => {
  const root = await project({ 'server.ts': 'x'.repeat(256 * 1024 + 1) });
  await expect(inspectBackendArchitecture(root)).rejects.toThrow(/limit|bytes/u);
});

it.skipIf(process.platform === 'win32')(
  'refuses to follow symlinks into another source tree',
  async () => {
    const other = await project({ 'outside.ts': 'export {};' });
    const root = await project({ 'server.ts': 'export {};' });
    await symlink(other, join(root, 'src'), 'dir');
    await expect(inspectBackendArchitecture(root)).rejects.toThrow(/symbolic link/u);
  },
);

it('reports nested package boundaries with their own alias scopes', async () => {
  const root = await project({
    'src/features/orders/package.json': JSON.stringify({ imports: { '#tax': './private.ts' } }),
    'src/features/orders/private.ts': 'export {};',
  });
  expect((await inspectBackendArchitecture(root)).diagnostics).toEqual([
    expect.objectContaining({
      file: 'src/features/orders/package.json',
      code: 'backend/unsupported',
    }),
  ]);
});

it('reports indirect loaders even when wrapped, assigned or imported under another name', async () => {
  const root = await project({
    'src/features/orders/parts/tax.cjs': 'module.exports = 1;',
    'src/features/billing/report.cjs': [
      "require('../orders/parts/tax.cjs');",
      "(require)('../orders/parts/tax.cjs');",
      "module['require']('../orders/parts/tax.cjs');",
      "const load = require; load('../orders/parts/tax.cjs');",
      "const { createRequire: bind } = require('node:module');",
      "bind(__filename)('../orders/parts/tax.cjs');",
      "const { require: read } = module; read('../orders/parts/tax.cjs');",
      "require['resolve']('../orders/parts/tax.cjs');",
      "const key = 'require'; module[key]('../orders/parts/tax.cjs');",
    ].join('\n'),
    'src/features/billing/server.mjs': [
      "import { createRequire as bind } from 'node:module';",
      "import * as modules from 'module';",
      "modules.createRequire(import.meta.url)('../orders/parts/tax.cjs');",
      "bind(import.meta.url)('../orders/parts/tax.cjs');",
    ].join('\n'),
  });
  const result = await inspectBackendArchitecture(root);
  expect(result.diagnostics.map((item) => [item.line, item.code])).toEqual([
    [1, 'backend/import'],
    ...[2, 3, 4, 5, 7, 8, 9, 1, 3].map((line) => [line, 'backend/unsupported']),
  ]);
});

it('keeps unrelated library methods and built-in module utilities available', async () => {
  const root = await project({
    'src/server.ts': [
      "import { builtinModules } from 'node:module';",
      "import { createRequire } from 'custom-router';",
      'const scope = createRequire(builtinModules);',
      "scope.require('example');",
      "scope['require']('example');",
      "scope.createRequire('example');",
    ].join('\n'),
  });
  expect((await inspectBackendArchitecture(root)).diagnostics).toEqual([]);
});

it('falls through a global path search only for declared packages and built-ins', async () => {
  const file = 'src/features/billing/check.ts';
  const tax = 'src/features/orders/parts/tax.ts';
  const config = {
    compilerOptions: { baseUrl: '.', paths: { '*': ['src/*'], alias: ['src/absent'] } },
  };
  const root = await project({
    'package.json': JSON.stringify({
      dependencies: {
        nanoid: '5',
        alias: '2',
        features: '1',
        '@lib/api': '4',
        local: 'workspace:*',
      },
      imports: { '#id': 'nanoid' },
    }),
    'tsconfig.json': JSON.stringify(config),
    [tax]: 'export {};',
    [file]: [
      "import 'nanoid';",
      "import '@lib/api/server';",
      "import 'node:http';",
      "import 'fs/promises';",
      "import '#id';",
      "import 'features/orders/parts/tax';",
      "import 'features/orders/parts/missing';",
      "import 'alias';",
      "import 'local';",
      "import 'unknown';",
    ].join('\n'),
  });
  const result = await inspectBackendArchitecture(root);
  expect(result.dependencies.slice(0, 5).map((edge) => edge.target.kind)).toEqual(
    Array<string>(5).fill('external'),
  );
  expect(result.dependencies[5]?.target).toEqual({ kind: 'local', path: tax });
  expect(result.diagnostics.map((item) => [item.line, item.code])).toEqual([
    [6, 'backend/import'],
    [7, 'backend/import'],
    [8, 'backend/unresolved'],
    [9, 'backend/unresolved'],
    [10, 'backend/unresolved'],
  ]);
});

it.each(['src/features/orders/parts/*', '../*', 'src/shared/finance/parts/*'])(
  'keeps missing private or out-of-project wildcard targets under %s in the ownership check',
  async (target) => {
    const root = await project({
      'package.json': JSON.stringify({ dependencies: { nanoid: '5' } }),
      'tsconfig.json': JSON.stringify({ compilerOptions: { paths: { '*': [target] } } }),
      'src/features/billing/report.ts': "import 'nanoid';",
    });
    expect((await inspectBackendArchitecture(root)).diagnostics).toMatchObject([
      { code: 'backend/import' },
    ]);
  },
);

it('retains a local source shadowing a declared library in a catch-all search', async () => {
  const root = await project({
    'package.json': JSON.stringify({ dependencies: { nanoid: '5' } }),
    'jsconfig.json': JSON.stringify({ compilerOptions: { baseUrl: 'src', paths: { '*': ['*'] } } }),
    'src/nanoid.ts': 'export {};',
    'src/server.js': "import 'nanoid';",
  });
  expect((await inspectBackendArchitecture(root)).dependencies).toMatchObject([
    { target: { kind: 'local', path: 'src/nanoid.ts' } },
  ]);
});
