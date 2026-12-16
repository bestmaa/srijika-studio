import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { compileBackend, inspectBackend } from '../src/backend/compiler.js';

const options = {
  baseUrl: './src',
  paths: { '@orders/*': ['features/orders/*'], '@shared/*': ['shared/*'] },
} as const;
const cancel = 'src/features/orders/operations/cancel';
const refund = 'src/features/orders/operations/refund/parts/refund.ts';
const part = { path: cancel + '/parts/pricing/total.ts', source: 'export const total = 3;' };
const money = { path: 'src/shared/money/index.ts', source: "export * from './rates.js';" };
const rates = { path: 'src/shared/money/rates.ts', source: 'export const rate = 1;' };

it('inspects Orders and passive project aliases without running code or counting generated output', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'orders-analysis-')));
  const write = async (path: string, source: string) => {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), source);
  };
  const marker = join(root, 'executed');
  const sentinel =
    "import { writeFileSync } from 'node:fs';\nwriteFileSync(" +
    JSON.stringify(marker) +
    ", 'unexpected');";
  const consumer = 'src/features/billing/summary.ts';
  const config = `{
    // Local aliases remain available without inherited project settings.
    "extends": "./missing-base.json",
    "compilerOptions": ${JSON.stringify(options)},
  }`;
  try {
    const fixture = new URL(
      '../../../tests/fixtures/backend/orders/orders.resource.ts',
      import.meta.url,
    );
    await Promise.all([
      write('tsconfig.json', config),
      readFile(fixture, 'utf8').then((source) =>
        write('src/features/orders/orders.resource.ts', source),
      ),
      write(cancel + '/cancel.action.ts', sentinel),
      write(part.path, part.source),
      write(money.path, money.source),
      write(rates.path, rates.source),
      write(consumer, "export * from '@shared/money';\nimport '@vendor/unlisted-library/helpers';"),
      write('srijika.server.ts', sentinel),
      write('.srijika/generated/client.ts', 'export {};\n'.repeat(40)),
    ]);
    const result = await inspectBackend(root);
    expect(result.diagnostics).toEqual([]);
    expect(result.model?.resources[0]?.operations['cancel']?.path).toBe('/api/orders/:id/cancel');
    await write(
      consumer,
      "import '@orders/operations/cancel/parts/pricing/total';\nimport 'features/orders/operations/cancel/parts/pricing/total';",
    );
    expect((await inspectBackend(root)).diagnostics).toEqual([
      expect.objectContaining({ code: 'backend/import', file: consumer, line: 1 }),
      expect.objectContaining({ code: 'backend/import', file: consumer, line: 2 }),
    ]);
    await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.each([
  '@orders/operations/cancel/parts/pricing/total.js',
  '../../cancel/parts/pricing/total.js',
])('points to the exact private re-export specifier for %s', (path) => {
  const header = '// 税率\r\n';
  const prefix = '/* 📦 */ export { total } from ';
  const literal = "'" + path + "'";
  const source = header + prefix + literal + ';\r\n';
  const start = header.length + prefix.length;
  const result = compileBackend([part, { path: refund, source }], options);
  expect(result.model).toBeNull();
  expect(result.diagnostics).toEqual([
    expect.objectContaining({
      code: 'backend/import',
      file: refund,
      line: 2,
      column: prefix.length + 1,
      start,
      end: start + literal.length,
    }),
  ]);
});

it('allows local parts and public shared entries while protecting shared internals and the source root', () => {
  const path = cancel + '/cancel.action.ts';
  const check = (source: string) =>
    compileBackend([part, money, rates, { path, source }], options).diagnostics;
  expect(
    check(
      "import '@orders/operations/cancel/parts/pricing/total';\nexport * from '@shared/money/index.js';",
    ),
  ).toEqual([]);
  expect(
    check("import type { Rate } from '@shared/money/rates';\nimport '../../../../../outside';"),
  ).toEqual([
    expect.objectContaining({ code: 'backend/import', line: 1 }),
    expect.objectContaining({ code: 'backend/import', line: 2 }),
  ]);
});

it('checks private alias targets even when resolution is missing or ambiguous', () => {
  const paths = {
    '@missing': ['features/orders/operations/cancel/parts/new'],
    '@choice': [
      'shared/money/index.ts',
      'features/orders/operations/cancel/parts/pricing/total.ts',
    ],
  };
  const source = "import '@missing';\nexport * from '@choice';";
  const { diagnostics } = compileBackend([money, rates, part, { path: refund, source }], {
    baseUrl: 'src',
    paths,
  });
  expect(diagnostics).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ code: 'backend/import', file: refund, line: 1 }),
      expect.objectContaining({ code: 'backend/import', file: refund, line: 2 }),
    ]),
  );
});

it('applies exact then longest matching aliases relative to the project without a baseUrl', () => {
  const paths = {
    '@cost/*': ['src/shared/money'],
    '@cost/private/*': [cancel + '/parts/pricing/*'],
    '@cost/private/public': ['src/shared/money'],
  };
  const source = "import '@cost/private/public';\nimport '@cost/private/total';";
  const inputs = [money, rates, part, { path: refund, source }];
  expect(compileBackend(inputs, { paths }).diagnostics).toEqual([
    expect.objectContaining({ code: 'backend/import', file: refund, line: 2 }),
  ]);
});

it('identifies cycles between aliased shared entries only for runtime references', () => {
  const price = {
    path: 'src/shared/price/index.ts',
    source: "export { amount } from '@shared/tax';",
  };
  const check = (source: string) =>
    compileBackend([price, { path: 'src/shared/tax/index.ts', source }], options).diagnostics;
  expect(check("export { type Price } from '@shared/price';")).toEqual([]);
  expect(check("export { type Price, amount } from '@shared/price';")).toEqual([
    expect.objectContaining({
      code: 'backend/shared-cycle',
      file: 'src/shared/tax/index.ts',
      line: 1,
    }),
  ]);
});

it('reports only the first excess meaningful line with a half-open UTF-16 range including CRLF', () => {
  const path = part.path;
  const accepted = [
    '/* 🧾',
    ' totals */',
    '',
    ...Array.from({ length: 28 }, (_, i) => 'export const n' + i + ' = ' + i + ';'),
    '// ignored',
    '',
  ].join('\r\n');
  expect(compileBackend([{ path, source: accepted }]).diagnostics).toEqual([]);
  const excess = "  export const next = '🍲';\r\n";
  const source = accepted + excess + 'export const last = 30;';
  expect(compileBackend([{ path, source }]).diagnostics).toEqual([
    expect.objectContaining({
      code: 'backend/line-limit',
      file: path,
      line: 33,
      column: 1,
      start: accepted.length,
      end: accepted.length + excess.length,
    }),
  ]);
});

it('keeps a private alias fallback and URL paths inside the same ownership checks', () => {
  const paths = { '#fallback': ['src/shared/money/index.ts', cancel + '/parts/missing.mjs'] };
  const source = [
    "import '#fallback';",
    "import './%2e%2e/%2e%2e/cancel/parts/pricing/total.js?raw';",
    "import 'file:///src/outside.ts';",
    "import 'C:/work/outside.ts';",
  ].join('\n');
  const result = compileBackend([money, rates, part, { path: refund, source }], { paths });
  expect(result.diagnostics.map(({ code, line }) => [code, line])).toEqual([
    ['backend/import', 1],
    ['backend/import', 2],
    ['backend/import', 3],
    ['backend/import', 4],
  ]);
});
