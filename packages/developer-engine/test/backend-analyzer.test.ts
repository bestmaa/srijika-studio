import { expect, it } from 'vitest';
import type { BackendAnalyzer, ImportTarget } from '../src/backend/analyzer.js';
import { analyzeBackendSources } from '../src/backend/ownership.js';
import { typescriptAnalyzer } from '../src/backend/typescript-analyzer.js';

const sample: BackendAnalyzer<number> = {
  language: 'example',
  publicEntries: ['public.mod'],
  analyze({ path, source }) {
    const lines = source.split('\n');
    const span = (line: number) => ({ file: path, line, column: 1, start: line - 1, end: line });
    const imports = lines.flatMap((text, i) => {
      const [keyword, ...values] = text.split(' ');
      if (!['load', 'type', 'missing', 'either'].includes(keyword!)) return [];
      const target: ImportTarget =
        keyword === 'either'
          ? { kind: 'ambiguous', candidates: values }
          : keyword === 'missing'
            ? { kind: 'unresolved', candidates: values }
            : { kind: 'local', path: values[0]! };
      return [
        { target, typeOnly: keyword === 'type', location: span(i + 1), specifier: values[0]! },
      ];
    });
    return {
      tree: lines.length,
      location: span(1),
      diagnostics: [],
      imports,
      meaningfulLines: lines.map((_, i) => span(i + 1)),
    };
  },
};

const example = (path: string, source = 'value') => ({ path, source });
const taxes = 'src/shared/taxes/public.mod';
const money = 'src/shared/money/public.mod';
const refund = 'src/features/orders/operations/refund/parts/calculate.mod';

it('applies shared rules to analyzer facts without requiring a TypeScript tree', () => {
  const results = analyzeBackendSources(
    [
      example(taxes, 'load ' + money),
      example(money, 'type ' + taxes),
      example(refund, 'load ' + taxes),
    ],
    sample,
  );
  expect(results.diagnostics).toEqual([]);
  expect(results.files.get(refund)).toMatchObject({
    tree: 1,
    owner: { kind: 'feature', root: 'src/features/orders/operations/refund' },
  });
  const cycle = analyzeBackendSources(
    [example(taxes, 'load ' + money), example(money, 'load ' + taxes)],
    sample,
  );
  expect(cycle.diagnostics).toEqual([
    expect.objectContaining({ code: 'backend/shared-cycle', file: taxes }),
  ]);
});

it('retains uncertain edges and enforces every candidate without guessing a runtime cycle', () => {
  const { unresolved, diagnostics } = analyzeBackendSources(
    [
      example(taxes, 'load ' + money),
      example(
        money,
        [
          'either ' + taxes + ' ' + refund,
          'missing src/shared/rates/detail.mod',
          'missing src/shared/rates/public.mod',
        ].join('\n'),
      ),
    ],
    sample,
  );
  expect(unresolved.map((edge) => edge.target.kind)).toEqual([
    'ambiguous',
    'unresolved',
    'unresolved',
  ]);
  expect(diagnostics.map((d) => [d.file, d.line, d.code])).toEqual([
    [money, 1, 'backend/import'],
    [money, 2, 'backend/import'],
  ]);
});

it('separates generated output without accepting a filename or a comment as an exemption', () => {
  const long = Array(29).fill('x').join('\n');
  const generated = '.srijika/generated/client.mod';
  const authored = 'src/generated/client.mod';
  const result = analyzeBackendSources(
    [example(generated, long), example(authored, long), example(refund, long.slice(2))],
    sample,
  );
  expect(result.generated).toEqual([generated]);
  expect(result.files.has(generated)).toBe(false);
  expect(result.diagnostics).toEqual([
    expect.objectContaining({ code: 'backend/line-limit', file: authored, line: 29 }),
  ]);
  const fake = analyzeBackendSources(
    [example('src/shared/money/generated.ts', '// generated\n' + 'work();\n'.repeat(29))],
    typescriptAnalyzer(),
  );
  expect(fake.diagnostics[0]).toMatchObject({ code: 'backend/line-limit', line: 30 });
});

it('rejects non-canonical source paths and imports leaving the project', () => {
  const result = analyzeBackendSources(
    [
      example('.srijika/generated/../../src/hidden.mod'),
      example('src/../outside.mod'),
      example('src/file.mod', 'load ../outside.mod'),
    ],
    sample,
  );
  expect(result.diagnostics.map((d) => d.code)).toEqual([
    'backend/path',
    'backend/path',
    'backend/import',
  ]);
});

it('distinguishes computed imports, missing local references and third-party modules', () => {
  const path = 'src/features/orders/inspect.ts';
  const results = analyzeBackendSources(
    [
      example(
        path,
        [
          "import library from 'unlisted-package';",
          "import './missing.js';",
          'export const load = (name: string) => import(name);',
        ].join('\n'),
      ),
    ],
    typescriptAnalyzer(),
  );
  expect(results.diagnostics).toEqual([]);
  expect(results.files.get(path)?.imports[0]?.target.kind).toBe('external');
  expect(results.unresolved).toMatchObject([
    {
      specifier: './missing.js',
      location: { line: 2 },
      target: { kind: 'unresolved', candidates: ['src/features/orders/missing.js'] },
    },
    { specifier: null, location: { line: 3 }, target: { kind: 'unresolved', candidates: [] } },
  ]);
});
