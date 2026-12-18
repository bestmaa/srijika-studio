import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { inspectBackendArchitecture } from '@srijika/developer-engine';
import { runSrijikaCli } from '../src/cli.js';

const roots: string[] = [];
const run = (...args: string[]) => runSrijikaCli(['backend', 'check', ...args]);
const libraries = { '@vendor/transport': '1.0.0', 'custom-router': '1.0.0' };

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function project(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'backend-architecture-')));
  roots.push(root);
  await Promise.all(
    Object.entries(files).map(async ([path, body]) => {
      const file = join(root, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, body);
    }),
  );
  return root;
}

async function report(exit: number, ...args: string[]) {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  expect(await run(...args, '--json')).toBe(exit);
  expect(log).toHaveBeenCalledOnce();
  const result = JSON.parse(String(log.mock.lastCall?.[0])) as Awaited<
    ReturnType<typeof inspectBackendArchitecture>
  >;
  log.mockRestore();
  expect(result).toMatchObject({ mode: 'architecture-only' });
  return result;
}

it('checks a bare server from the current directory with no resource or package manifest', async () => {
  const root = await project({
    'src/server.ts':
      "import { createServer } from 'node:http';\nexport const server = createServer();",
  });
  vi.spyOn(process, 'cwd').mockReturnValue(root);
  expect(await report(0, '--architecture-only')).toMatchObject({
    files: [{ path: 'src/server.ts', owner: { kind: 'project' } }],
    dependencies: [{ specifier: 'node:http', target: { kind: 'external' } }],
    diagnostics: [],
  });
});

it('checks a standalone JavaScript entry point without a source directory', async () => {
  const root = await project({
    'server.mjs': "import { createServer } from 'node:http';\ncreateServer();",
  });
  expect(await report(0, root, '--architecture-only')).toMatchObject({
    files: [{ path: 'server.mjs', meaningfulLines: 2 }],
    diagnostics: [],
  });
});

it('checks one mixed-language package offline without starting the app or changing files or data', async () => {
  const files = {
    'package.json': JSON.stringify({ private: true, workspaces: ['apps/*'] }),
    'apps/other/src/invalid.ts': 'export const broken = ;',
    'apps/other/src/worker.py': 'raise RuntimeError()',
    'apps/shop/package.json': JSON.stringify({ type: 'module', dependencies: libraries }),
    'apps/shop/src/server.js':
      "import '@vendor/transport/http';\nimport 'custom-router';\nimport './routes.js';",
    'apps/shop/src/routes.ts':
      "import { writeFileSync } from 'node:fs';\nwriteFileSync(new URL('../data.sqlite', import.meta.url), 'started');",
    'apps/shop/data.sqlite': 'unchanged',
    'apps/shop/srijika.server.ts': "throw new Error('Bindings started');",
  };
  const root = await project(files);
  const shop = join(root, 'apps/shop');
  const before = (await readdir(root, { recursive: true })).sort();
  const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Offline'));
  vi.stubEnv('DATABASE_URL', 'unavailable');
  vi.stubEnv('MIGRATION_DATABASE_URL', 'unavailable');
  const result = await report(0, '--architecture-only', shop);
  expect(result.diagnostics).toEqual([]);
  expect(result.files.map((entry) => entry.path)).toEqual([
    'src/routes.ts',
    'src/server.js',
    'srijika.server.ts',
  ]);
  expect(result.dependencies).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        specifier: '@vendor/transport/http',
        target: { kind: 'external' },
      }),
      expect.objectContaining({ specifier: 'custom-router', target: { kind: 'external' } }),
      expect.objectContaining({
        specifier: './routes.js',
        target: { kind: 'local', path: 'src/routes.ts' },
      }),
    ]),
  );
  expect(network).not.toHaveBeenCalled();
  expect((await readdir(root, { recursive: true })).sort()).toEqual(before);
  await Promise.all(
    Object.entries(files).map(async ([path, body]) =>
      expect(await readFile(join(root, path), 'utf8')).toBe(body),
    ),
  );
});

it.each(['ts', 'js'])(
  'reports the same private import and 29th line for a .%s server',
  async (extension) => {
    const file = 'src/features/billing/entry.' + extension;
    const root = await project({
      ...(extension === 'js' && {
        'package.json': JSON.stringify({ type: 'module', dependencies: libraries }),
        'src/server.js': "import '@vendor/transport/http';\nimport 'custom-router';",
      }),
      [file]: "import '../orders/parts/tax.js';\n" + 'export {};\n'.repeat(28),
      ['src/features/orders/parts/tax.' + extension]: 'export const tax = 2;',
    });
    const result = await report(1, root, '--architecture-only');
    expect(result.diagnostics).toHaveLength(2);
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'backend/import', file, line: 1, column: 8 }),
        expect.objectContaining({ code: 'backend/line-limit', file, line: 29, column: 1 }),
      ]),
    );
  },
);

it('resolves local aliases, package imports and self exports to the same private owner', async () => {
  const file = 'src/features/billing/entry.ts';
  const target = 'src/features/orders/parts/tax.ts';
  const root = await project({
    'package.json': JSON.stringify({
      name: '@shop/api',
      imports: { '#private': './' + target },
      exports: { './tax': './' + target },
    }),
    'tsconfig.json': JSON.stringify({
      compilerOptions: { baseUrl: 'src', paths: { '@orders/*': ['features/orders/*'] } },
    }),
    [target]: 'export type Tax = number;',
    [file]: [
      "export type { Tax } from '@orders/parts/tax';",
      "export * from '#private';",
      "import '@shop/api/tax';",
      "import './%2e%2e/orders/parts/tax.ts';",
    ].join('\n'),
  });
  const result = await report(1, root, '--architecture-only');
  expect(result).toMatchObject({
    dependencies: [
      '@orders/parts/tax',
      '#private',
      '@shop/api/tax',
      './%2e%2e/orders/parts/tax.ts',
    ].map((specifier, index) => ({
      specifier,
      typeOnly: index === 0,
      target: { kind: 'local', path: target },
      location: { file, line: index + 1 },
    })),
    diagnostics: [1, 2, 3, 4].map((line) => ({ code: 'backend/import', file, line })),
  });
});

it('distinguishes computed imports from missing local modules', async () => {
  const file = 'src/server.ts';
  const root = await project({
    [file]: "export const load = (name: string) => import(name);\nexport * from './absent.js';",
  });
  const result = await report(1, root, '--architecture-only');
  expect(result.diagnostics).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ code: 'backend/unsupported', file, line: 1 }),
      expect.objectContaining({ code: 'backend/unresolved', file, line: 2 }),
    ]),
  );
});

it('reports a private alias candidate in text mode even with a public fallback', async () => {
  const file = 'src/features/billing/order.ts';
  const root = await project({
    [file]: "import '@choice';",
    'src/shared/money/index.ts': 'export const rate = 1;',
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        paths: {
          '@choice': ['src/features/orders/parts/not-indexed.mjs', 'src/shared/money'],
        },
      },
    }),
  });
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  expect(await run(root, '--architecture-only')).toBe(1);
  expect(log).toHaveBeenCalledWith(expect.stringContaining('Architecture only'));
  expect(error).toHaveBeenCalledWith(expect.stringContaining(file + ':1:8 backend/import'));
});

it('rejects an empty source tree and a value passed to the mode flag', async () => {
  const root = await project({ 'src/README.md': 'No application files.' });
  await expect(run(root, '--architecture-only')).rejects.toThrow(/source|files/i);
  await expect(run(root, '--architecture-only=yes')).rejects.toThrow(/does not accept/);
});

it('allows the project entry to use a feature facade and keeps implementation files private', async () => {
  const root = await project({
    'srijika.server.ts': "import { annotate } from './src/features/orders/public.ts';",
    'src/features/orders/public.ts':
      "export { annotate } from './operations/annotate/annotate.action.ts';",
    'src/features/orders/operations/annotate/annotate.action.ts': 'export const annotate = 1;',
  });
  expect((await report(0, root, '--architecture-only')).diagnostics).toEqual([]);
  await writeFile(
    join(root, 'srijika.server.ts'),
    "import './src/features/orders/operations/annotate/annotate.action.ts';",
  );
  await writeFile(join(root, 'src/peer.ts'), "import './features/orders/public.ts';");
  const diagnostics = (await report(1, root, '--architecture-only')).diagnostics;
  expect(diagnostics.map((d) => d.code)).toEqual(['backend/import', 'backend/import']);
});

it('runs the Python analyzer offline without loading settings, app code or dependencies', async () => {
  const root = await project({
    'app.py':
      'import missing_framework as app\nimport settings\nraise RuntimeError("do not execute")',
    'settings.py': 'from pathlib import Path\nPath(__file__).with_name("marker").touch()',
    'pyproject.toml': 'invalid project configuration',
    'server.js': 'throw new Error("unrelated")',
  });
  const before = await readdir(root);
  vi.stubEnv('PATH', '');
  const args = [root, '--architecture-only', '--target', 'python'];
  const result = await report(0, ...args);
  expect(result.files.map((f) => f.path)).toEqual(['app.py', 'settings.py']);
  expect(result.diagnostics).toEqual([]);
  expect(JSON.stringify(result)).not.toContain('do not execute');
  expect(await readdir(root)).toEqual(before);
  await writeFile(join(root, 'app.py'), '__import__(name)');
  expect((await report(1, ...args)).diagnostics).toMatchObject([
    { code: 'backend/python-edge', file: 'app.py', line: 1, column: 1 },
  ]);
  await expect(run(root, '--target', 'python')).rejects.toThrow(/--architecture-only/);
});
