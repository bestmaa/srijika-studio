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
