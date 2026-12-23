import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import { inspectGoPackages } from '../src/backend/go-analyzer.js';

const manifest = 'module example.org/shop\n\ngo 1.22\n';
const order = 'features/orders';
const quote = order + '/operations/quote';
const price = 'shared/money';
const options = 'srijika.go.json';
async function project(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'go-architecture-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const sources = { 'go.mod': manifest, ...files };
  await Promise.all(
    Object.entries(sources).map(async ([file, source]) => {
      const dest = join(root, file);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, source);
    }),
  );
  return root;
}
async function scan(files: Record<string, string>) {
  const root = await project(files);
  const report = await inspectBackendArchitecture(root);
  expect(await inspectBackendArchitecture(root, 'go')).toEqual(report);
  return report;
}
function use(name: string, target: string, alias = '_') {
  return 'package ' + name + '\nimport ' + alias + ' "example.org/shop/' + target + '"\n';
}

it.each(['net/http', 'github.com/go-chi/chi/v5'])(
  'traces an offline %s server into package owners',
  async (router) => {
    const text = 'package parts\n\n// comments do not count\n' + 'const _ = 1\n'.repeat(27);
    const files = {
      'cmd/serve/main.go':
        use('main', order, 'orders') + 'import _ "' + router + '"\nfunc main(){ orders.Start() }\n',
      [order + '/serve.go']: use('orders', quote, 'bill') + 'func Start(){ bill.Quote() }\n',
      [quote + '/quote.go']:
        use('quote', price, '.') +
        'import _ "example.org/shop/' +
        quote +
        '/parts"\nfunc Quote(){ Total() }\n',
      [quote + '/parts/rule.go']: text,
      [price + '/amount.go']: 'package currency\nfunc Total(){}\n',
      [price + '/round.go']: 'package currency\nfunc Round(){}\n',
      [price + '/money_test.go']:
        use('currency_test', price, 'money') + 'func verify(){ money.Round() }\n',
    };
    const ok = await scan(files);
    expect(ok.diagnostics).toEqual([]);
    expect(ok.files.find((f) => f.path.endsWith('/rule.go'))).toMatchObject({
      owner: { kind: 'feature', root: 'src/' + quote },
      meaningfulLines: 28,
    });
    const refs = ok.dependencies.filter(
      (edge) => edge.location.file === quote + '/quote.go' && edge.specifier?.endsWith(price),
    );
    expect(refs.map((edge) => edge.target)).toEqual([
      { kind: 'local', path: price + '/amount.go' },
      { kind: 'local', path: price + '/round.go' },
    ]);
    expect(refs[0]).toMatchObject({ alias: '.', location: { line: 2, column: 10 } });
    expect(ok.dependencies).toContainEqual(
      expect.objectContaining({ specifier: router, target: { kind: 'external' } }),
    );
    const bad = await scan({ ...files, [quote + '/parts/rule.go']: text + 'const _ = 2\n' });
    expect(bad.diagnostics).toMatchObject([{ code: 'backend/line-limit', line: 31 }]);
  },
);

it('enforces private features, child operations, internal trees, shared facades and cycles', async () => {
  const result = await scan({
    'main.go': use('main', quote + '/parts'),
    [order + '/serve.go']: use('orders', quote + '/parts'),
    [quote + '/parts/log.go']: use('parts', price + '/private'),
    [quote + '/internal/rate/fee.go']: 'package rate\n',
    [quote + '/quote.go']: use('quote', quote + '/internal/rate'),
    [order + '/operations/pay/pay.go']: use('pay', quote, 'alias'),
    'features/items/detail.go': use('items', order, '.'),
    'src/features/items/peek.go': use('items', quote + '/internal/rate'),
    [price + '/value.go']: use('money', 'shared/currency'),
    [price + '/private/key.go']: 'package private\n',
    'shared/currency/convert.go': use('currency', price),
  });
  const violations = result.diagnostics.filter((d) => d.code === 'backend/import');
  expect([...new Set(violations.map((d) => d.file))].sort()).toEqual(
    [
      'main.go',
      order + '/serve.go',
      quote + '/parts/log.go',
      order + '/operations/pay/pay.go',
      'features/items/detail.go',
      'src/features/items/peek.go',
    ].sort(),
  );
  expect(violations.some((d) => d.message.includes('internal'))).toBe(true);
  expect(result.diagnostics.filter((d) => d.code === 'backend/shared-cycle')).toHaveLength(1);
});

it('resolves workspace packages and catches a private edge across local replacement aliases', async () => {
  const result = await scan({
    'go.work': 'go 1.22\nuse (\n .\n ./money\n)\n',
    'go.mod': manifest + 'replace private.example/products => ./features/products\n',
    'money/go.mod': 'module example.org/money\ngo 1.22\n',
    'money/shared/cents/value.go': 'package cents\nfunc Total(){}\n',
    'features/products/go.mod': 'module private.example/products\ngo 1.22\n',
    'features/products/hidden.go': 'package products\n',
    'features/orders/serve.go':
      'package orders\nimport (\n _ "example.org/money/shared/cents"\n _ "private.example/products"\n)\n',
  });
  expect(result.diagnostics).toMatchObject([{ code: 'backend/import', line: 4 }]);
  expect(result.dependencies.map((edge) => edge.target)).toEqual([
    { kind: 'local', path: 'money/shared/cents/value.go' },
    { kind: 'local', path: 'features/products/hidden.go' },
  ]);
});

it('reports colliding dot exports, aliases and conflicting package names at their source', async () => {
  const result = await scan({
    'main.go':
      'package main\nimport (\n . "example.org/shop/a"\n . "example.org/shop/b"\n name "example.org/shop/x"\n name "example.org/shop/y"\n _ "example.org/shop/conflict"\n)\n',
    'a/show.go': 'package a\nfunc Exported(){}\n',
    'b/show.go': 'package b\nfunc Exported(){}\n',
    'x/x.go': 'package x\n',
    'y/y.go': 'package y\n',
    'conflict/one.go': 'package one\n',
    'conflict/two.go': 'package two\n',
  });
  expect(
    result.diagnostics.filter((d) => d.file === 'main.go').map((d) => [d.code, d.line]),
  ).toEqual([
    ['backend/ambiguous', 4],
    ['backend/ambiguous', 6],
    ['backend/ambiguous', 7],
  ]);
  expect(result.dependencies.at(-1)?.target).toEqual({
    kind: 'ambiguous',
    candidates: ['conflict/one.go', 'conflict/two.go'],
  });
});

it('chooses only active production files as import targets and checks test imports separately', async () => {
  const files = {
    'main.go': use('main', 'impl'),
    'impl/impl_test.go': use('impl', 'features/orders/parts'),
    'impl/impl_windows.go': '//go:build premium\n\npackage impl\n',
    'features/orders/parts/list.go': 'package parts\n',
  };
  const missing = await scan(files);
  expect(missing.diagnostics.map((d) => d.code)).toEqual(['backend/import', 'backend/unresolved']);
  const selected = await scan({
    ...files,
    [options]: JSON.stringify({ version: 1, tests: false, os: 'windows', tags: ['premium'] }),
  });
  expect(selected.diagnostics).toEqual([]);
  expect(selected.dependencies).toMatchObject([{ target: { path: 'impl/impl_windows.go' } }]);
});

it('reports missing or unsupported paths and rejects invalid target settings', async () => {
  const bad = await scan({
    'main.go': 'package main\nimport _ "../outside"\nimport _ "example.org/shop/missing"\n',
  });
  expect(bad.diagnostics.map((d) => d.code)).toEqual(['backend/unsupported', 'backend/unresolved']);
  for (const choice of [
    { os: 'absent' },
    { tags: ['a', 'a'] },
    { unknown: true },
    { tests: 'false' },
  ]) {
    const root = await project({
      'main.go': 'package main\n',
      [options]: JSON.stringify({ version: 1, ...choice }),
    });
    await expect(inspectBackendArchitecture(root)).rejects.toThrow(/srijika\.go\.json/);
  }
});

it('checks the existing standard library Go prototype with its tests offline', async () => {
  const root = fileURLToPath(new URL('../../../examples/go-prototype', import.meta.url));
  const report = await inspectBackendArchitecture(root);
  expect(report.diagnostics).toEqual([]);
  expect(report.files.some((f) => f.path.endsWith('_test.go'))).toBe(true);
});

it('finds cycles across multiple files in the same feature without linking tests into production', async () => {
  const files = {
    'features/orders/place/place.go': use('place', 'features/orders/parts'),
    'features/orders/parts/entry.go': 'package parts\n',
    'features/orders/parts/dependency_test.go': use('parts_test', 'features/orders/place'),
  };
  expect((await scan(files)).diagnostics).toEqual([]);
  const cycle = await scan({
    ...files,
    'features/orders/parts/bind.go': use('parts', 'features/orders/place'),
  });
  expect(cycle.diagnostics).toMatchObject([{ code: 'backend/go-cycle', line: 2 }]);
});

it('checks an internal package reached by an outside workspace member via replacement', async () => {
  const report = await scan({
    'go.mod': manifest + 'replace vendor.example/sdk => ./sdk\n',
    'sdk/go.mod': 'module vendor.example/sdk\n\ngo 1.22\n',
    'sdk/internal/auth/key.go': 'package auth\n',
    'main.go': 'package main\nimport _ "vendor.example/sdk/internal/auth"\n',
  });
  expect(report.diagnostics).toMatchObject([{ code: 'backend/import' }]);
  expect(report.diagnostics[0]?.message).toContain('internal');
});

it('keeps external test dependencies out of shared runtime cycles while enforcing privacy', async () => {
  const files = {
    'shared/a/a.go': use('a', 'shared/b'),
    'shared/b/b.go': 'package b\n',
    'shared/b/smoke_test.go': use('b_test', 'shared/a'),
  };
  const report = await scan(files);
  expect(report.diagnostics).toEqual([]);
  expect(report.dependencies.at(-1)).toMatchObject({ testOnly: true, typeOnly: false });
  const bad = await scan({
    ...files,
    'shared/b/smoke_test.go': use('b_test', 'shared/a/parts'),
    'shared/a/parts/secret.go': 'package parts\n',
  });
  expect(bad.diagnostics).toMatchObject([{ code: 'backend/import' }]);
});

it('does not collapse two different physical shared owners into a single private scope', async () => {
  const result = await scan({
    'src/shared/money/entry.go': use('money', 'shared/money/parts'),
    'shared/money/parts/private.go': 'package parts\n',
  });
  expect(result.diagnostics.some((d) => d.code === 'backend/ambiguous')).toBe(true);
});

it('separates a workspace member named src from a root owner with the same name', async () => {
  const result = await scan({
    'go.work': 'go 1.22\nuse (\n .\n ./src\n)\n',
    'src/go.mod': 'module example.org/nested\ngo 1.22\n',
    'features/orders/main.go':
      'package orders\nimport _ "example.org/nested/features/orders/parts"\n',
    'src/features/orders/parts/detail.go': 'package parts\n',
  });
  expect(result.diagnostics).toMatchObject([
    { code: 'backend/import', file: 'features/orders/main.go' },
  ]);
});

it('checks features inside a workspace member under a shared directory', async () => {
  const result = await scan({
    'go.work': 'go 1.22\nuse ./shared/service\n',
    'shared/service/go.mod': manifest,
    'shared/service/features/orders/list.go': use('orders', 'features/products/parts'),
    'shared/service/features/products/parts/detail.go': 'package parts\n',
  });
  expect(result.diagnostics).toMatchObject([{ code: 'backend/import' }]);
});

it('allows distinct aliases for the same library and diagnoses colliding declarations', async () => {
  const result = await scan({
    'main.go':
      'package main\nimport (\n "net/http"\n "net/http"\n . "example.org/shop/orders"\n a "fmt"\n b "fmt"\n)\nfunc Show(){}\n',
    'orders/main.go': 'package orders\nfunc Show(){}\n',
  });
  expect(result.diagnostics.map((d) => [d.code, d.line])).toEqual([
    ['backend/ambiguous', 4],
    ['backend/ambiguous', 5],
  ]);
});

it.each(['features', 'shared'])(
  'lets a module under %s compose its own public feature',
  async (prefix) => {
    const dir = prefix + '/service';
    const report = await scan({
      'go.work': 'go 1.22\nuse ./' + dir + '\n',
      [dir + '/go.mod']: manifest,
      [dir + '/cmd/serve/main.go']: use('main', 'features/orders'),
      [dir + '/features/orders/entry.go']: 'package orders\n',
    });
    expect(report.diagnostics).toEqual([]);
    expect(report.files.find((f) => f.path.endsWith('/main.go'))?.owner.kind).toBe('project');
  },
);

it('requires safe, distinct package directories with active sources for a partial check', async () => {
  const root = await project({
    'cmd/api/main.go': 'package main\n',
    'cmd/api/other_windows.go': 'not selected\n',
    'features/tasks/worker_windows.go': 'package tasks\n',
  });
  for (const checkPackages of [
    [],
    [''],
    ['cmd/api', 'cmd/api'],
    ['../cmd'],
    ['../...'],
    ['cmd/./api'],
    ['cmd//api'],
    ['cmd/api/'],
    ['cmd/*'],
    ['cmd/api/main.go/..'],
    ['vendor/...'],
    ['/cmd/api'],
    ['C:\\cmd\\api'],
    ['.srijika/...'],
    ['features/../cmd'],
    ['ignored\u0000'],
    ['_private/...'],
    ['...'],
    Array.from({ length: 129 }, (_, i) => 'a' + i),
  ]) {
    await writeFile(join(root, options), JSON.stringify({ version: 1, checkPackages }));
    await expect(inspectGoPackages(root), JSON.stringify(checkPackages)).rejects.toThrow(
      /checkPackages/,
    );
  }
  for (const entry of ['cmd', 'cmd/api/main.go', 'features/...', 'missing']) {
    await writeFile(
      join(root, options),
      JSON.stringify({ version: 1, checkPackages: ['cmd/api', entry] }),
    );
    await expect(inspectGoPackages(root)).rejects.toThrow(/No active Go sources for checkPackages/);
  }
  await writeFile(join(root, options), JSON.stringify({ version: 1, checkPackages: ['cmd/api'] }));
  await rm(join(root, 'go.mod'));
  await expect(inspectGoPackages(root)).rejects.toThrow(/go.mod or go.work/);
});

it('checks all files and owners in package trees, including workspace dependencies', async () => {
  const root = await project({
    'go.work': 'go 1.22\nuse .\nuse ./modules/billing\n',
    'modules/billing/go.mod': 'module shop.test/billing\n',
    'modules/billing/logging/log.go': 'package logging\n',
    'cmd/api/main.go': use('main', 'features/orders/parts'),
    'cmd/api/main_test.go': 'package main\n',
    'cmd/apiv2/main.go': 'invalid Go in another API\n',
    'features/other/main.go': 'invalid Go in a sibling feature\n',
    'features/orders/main.go': 'package orders\nimport _ "shop.test/billing/logging"\n',
    'features/orders/parts/value.go': 'package parts\n' + 'const _ = 1\n'.repeat(28),
    'features/orders/parts/detail.go': 'package parts\n',
    [options]: JSON.stringify({
      version: 1,
      checkPackages: ['cmd/api', 'features/orders/...', 'modules/billing/logging'],
    }),
  });
  const { files, diagnostics, dependencies } = await inspectGoPackages(root);
  expect(files.map(({ path }) => path)).toEqual([
    'cmd/api/main.go',
    'cmd/api/main_test.go',
    'features/orders/main.go',
    'features/orders/parts/detail.go',
    'features/orders/parts/value.go',
    'modules/billing/logging/log.go',
  ]);
  expect(diagnostics.some((d) => d.code === 'backend/import')).toBe(true);
  expect(diagnostics.some((d) => d.code === 'backend/line-limit')).toBe(true);
  expect(diagnostics.some((d) => d.code === 'backend/syntax')).toBe(false);
  expect(dependencies.at(-1)?.target).toEqual({
    kind: 'local',
    path: 'modules/billing/logging/log.go',
  });
  expect(
    (await inspectBackendArchitecture(root, 'go')).diagnostics.some(
      (d) => d.code === 'backend/syntax',
    ),
  ).toBe(true);
});

it('does not resolve an overlapping module by ignoring the other candidate', async () => {
  const root = await project({
    'go.work': 'go 1.22\nuse .\nuse ./modules/logging\n',
    'modules/logging/go.mod': 'module example.org/shop/shared/logging\n',
    'modules/logging/main.go': 'package logging\n',
    'cmd/api/main.go': use('main', 'shared/logging'),
    'shared/logging/main.go': 'package logging\n',
    [options]: JSON.stringify({ version: 1, checkPackages: ['cmd/api', 'shared/logging'] }),
  });
  expect((await inspectGoPackages(root)).diagnostics).toMatchObject([
    { code: 'backend/ambiguous' },
  ]);
});
