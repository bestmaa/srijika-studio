import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { ImportTarget } from '../src/backend/analyzer.js';
import { readArchitectureOptions } from '../src/backend/architecture-packages.js';
import { analyzeBackendSources } from '../src/backend/ownership.js';
import { readTypeScriptOptions, typescriptAnalyzer } from '../src/backend/typescript-analyzer.js';
import { SrijikaProjectFileSystem } from '../src/project-filesystem.js';

const roots: string[] = [];
const billing = 'src/features/billing/report.ts';
const tax = 'src/features/orders/parts/tax.mts';
const money = 'src/shared/money/index.cts';

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function project(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'package-analysis-')));
  roots.push(root);
  await Promise.all(
    Object.entries(files).map(([path, source]) => writeFile(join(root, path), source)),
  );
  return SrijikaProjectFileSystem.open(root);
}

async function inspect(manifest: unknown, imports: string[], paths: Record<string, string[]> = {}) {
  const fs = await project({
    'package.json': JSON.stringify(manifest),
    'jsconfig.json': JSON.stringify({ compilerOptions: { baseUrl: 'src', paths } }),
  });
  const options = await readArchitectureOptions(fs);
  const source = imports.map((name) => 'import ' + JSON.stringify(name) + ';').join('\n');
  const report = analyzeBackendSources(
    [
      { path: billing, source },
      ...[tax, money, 'src/index.js'].map((path) => ({ path, source: 'export {};' })),
    ],
    typescriptAnalyzer(options),
  );
  return {
    targets: report.files.get(billing)?.imports.map((i) => i.target),
    diagnostics: report.diagnostics,
  };
}

it('follows import maps, scoped self exports and local package paths without installing dependencies', async () => {
  const manifest = {
    name: '@shop/server',
    imports: {
      '#alias/*': './src/shared/*',
      '#alias/parts/*': './src/features/orders/parts/*.mjs',
      '#alias/parts/public': '@shop/server',
      '#from-package': 'local-orders/parts/tax',
      '#http': 'vendor-server/router',
    },
    exports: {
      '.': {
        node: ['./src/shared/money/index.cjs', './src/shared/money'],
        default: './src/shared/money',
      },
      './orders/*': './src/features/orders/*',
    },
    dependencies: {
      'local-orders': 'file:./src/features/orders/',
      'vendor-server': '^2',
      '@shop/reports': 'workspace:*',
    },
    devDependencies: { '@shop/money': 'link:src/shared/money' },
  };
  const { targets, diagnostics } = await inspect(manifest, [
    '#alias/money',
    '#alias/parts/public',
    '@shop/money/index.cjs',
    '#alias/parts/tax',
    '@shop/server/orders/parts/tax',
    '#from-package',
    'local-orders/parts/tax',
    '#http',
    'vendor-server/router',
    'node:fs',
  ]);
  expect(targets).toEqual([
    ...Array<ImportTarget>(3).fill({ kind: 'local', path: money }),
    ...Array<ImportTarget>(4).fill({ kind: 'local', path: tax }),
    ...Array<ImportTarget>(3).fill({ kind: 'external' }),
  ]);
  expect(diagnostics.map((d) => [d.code, d.line])).toEqual(
    [4, 5, 6, 7].map((line) => ['backend/import', line]),
  );
});

it('preserves local paths from all conditions, arrays and overlapping compiler aliases', async () => {
  const { targets, diagnostics } = await inspect(
    {
      name: 'orders',
      imports: { '#cost': './' + tax },
      exports: { import: ['./' + money], require: './' + tax },
    },
    ['orders', '#cost', '#ts-only'],
    { '#cost': ['shared/money'], '#ts-only': ['features/orders/parts/tax'] },
  );
  expect(targets).toEqual([
    { kind: 'ambiguous', candidates: [money, tax] },
    { kind: 'ambiguous', candidates: [money, tax] },
    { kind: 'local', path: tax },
  ]);
  expect(diagnostics.map((d) => d.code)).toEqual(Array<string>(3).fill('backend/import'));
});

it('supports an alias declared only in tsconfig and the implicit src/ path without a manifest', async () => {
  const fs = await project({
    'tsconfig.json': JSON.stringify({
      compilerOptions: { paths: { '#money': ['src/shared/money'] } },
    }),
  });
  const analyzer = typescriptAnalyzer(await readArchitectureOptions(fs));
  const result = analyzeBackendSources(
    [
      { path: billing, source: "import '#money';\nimport 'src/shared/money';" },
      { path: money, source: 'export {};' },
    ],
    analyzer,
  );
  expect(result.diagnostics).toEqual([]);
  expect(result.files.get(billing)?.imports.map((i) => i.target)).toEqual([
    { kind: 'local', path: money },
    { kind: 'local', path: money },
  ]);
});

it('treats the package name as a source entry when exports are absent', async () => {
  const { targets, diagnostics } = await inspect({ name: 'orders' }, [
    'orders',
    'orders/features/orders/parts/tax',
  ]);
  expect(targets).toEqual([
    { kind: 'local', path: 'src/index.js' },
    { kind: 'local', path: tax },
  ]);
  expect(diagnostics).toMatchObject([{ code: 'backend/import', line: 2 }]);
});

it('never treats unavailable package-local imports as external libraries', async () => {
  const { targets } = await inspect(
    {
      name: 'server',
      imports: { '#cycle': '#cycle', '#blocked': null, '#escape': './src/../outside.js' },
      exports: { './public': './' + money },
      dependencies: {
        linked: 'link:./src/shared/money',
        outside: 'file:../private',
        other: 'workspace:*',
        missing: 'portal:./src',
        remote: 'https://example.invalid/library.tgz',
      },
    },
    [
      'linked/../private',
      'linked/%2e%2e/private',
      '#cycle',
      '#unknown',
      '#blocked',
      '#escape',
      'server/private',
      'outside',
      'other',
      'missing',
      'remote',
    ],
  );
  expect(targets).toEqual([
    ...Array<ImportTarget>(10).fill({ kind: 'unresolved', candidates: [] }),
    { kind: 'external' },
  ]);
});

it.each(['ts', 'js', 'mts', 'mjs', 'cts', 'cjs', 'tsx', 'jsx'])(
  'resolves .%s files and directory indexes',
  (extension) => {
    const suffix = extension.replace('t', 'j');
    const part = 'src/features/billing/part.' + extension;
    const index = 'src/shared/money/index.' + extension;
    const result = analyzeBackendSources(
      [
        { path: billing, source: "import './part." + suffix + "';\nimport '../../shared/money';" },
        { path: part, source: 'export {};' },
        { path: index, source: 'export {};' },
      ],
      typescriptAnalyzer(),
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.files.get(billing)?.imports.map((i) => i.target)).toEqual([
      { kind: 'local', path: part },
      { kind: 'local', path: index },
    ]);
  },
);

it('prioritizes local TypeScript config and rejects inherited settings only in architecture mode', async () => {
  const fs = await project({
    'jsconfig.json': 'invalid',
    'tsconfig.json': JSON.stringify({
      extends: './not-read.json',
      compilerOptions: { baseUrl: 'src' },
    }),
  });
  await expect(readTypeScriptOptions(fs)).resolves.toEqual({ baseUrl: 'src' });
  await expect(readArchitectureOptions(fs)).rejects.toThrow(/extends/);
});

it.each([
  '{',
  '[]',
  JSON.stringify({ imports: { 'bad*key*': './src/x' } }),
  ' '.repeat(256 * 1024 + 1),
])('rejects malformed or oversized package metadata', async (source) => {
  const fs = await project({ 'package.json': source });
  await expect(readArchitectureOptions(fs)).rejects.toThrow(/package\.json/);
});

it('distinguishes an installed archive from a live directory alias', async () => {
  const { targets } = await inspect(
    {
      dependencies: {
        sdk: 'file:./sdk.tgz',
        toolkit: 'file:./sdk.tar.gz',
        local: 'link:./src/shared/money',
      },
    },
    ['sdk/adapter', 'toolkit', 'local'],
  );
  expect(targets).toEqual([
    { kind: 'external' },
    { kind: 'external' },
    { kind: 'local', path: money },
  ]);
});
