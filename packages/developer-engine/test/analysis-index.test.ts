import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { BackendAnalysisIndex } from '../src/backend/analysis-index.js';
import { compileBackend } from '../src/backend/compiler.js';
import { loadProjectImpact } from '../src/backend/context.js';
import type { ImpactCacheStats } from '../src/backend/impact-cache.js';
import type { TypeScriptAnalysisOptions } from '../src/backend/typescript-resolution.js';

const chain = {
  'shared/fees/fee.ts': 'export const fee = 1;',
  'shared/fees/index.ts': "export * from './fee';",
  'shared/totals/index.ts': "export { fee } from '../fees';",
  'features/orders/cost.ts': "export { fee } from '../../shared/totals';",
  'features/stock/count.ts': 'export const count = 8;',
};

function fixture() {
  const files: Record<string, string> = { ...chain };
  const index = new BackendAnalysisIndex();
  function check(options: TypeScriptAnalysisOptions = {}) {
    const input = Object.entries(files).map(([file, source]) => ({ path: 'src/' + file, source }));
    const actual = compileBackend(input, options, undefined, index);
    expect(actual).toEqual(compileBackend(input, options));
    return { result: actual, stats: index.stats! };
  }
  return { files, check };
}

it('invalidates every importing owner once, retaining unrelated diagnostics across cycles', () => {
  const { files, check } = fixture();
  files['features/stock/count.ts'] = 'update();\n'.repeat(29);
  const initial = check();
  expect(initial.stats).toMatchObject({ reason: 'initial', analyzed: 5, reused: 0 });
  expect(initial.result.diagnostics[0]?.code).toBe('backend/line-limit');
  initial.result.diagnostics[0]!.message = 'mutated';
  expect(check().stats).toMatchObject({ reason: 'unchanged', analyzed: 0, reused: 5 });
  files['shared/fees/fee.ts'] = "export { fee } from '../totals';";
  const cyclic = check();
  expect(cyclic.stats).toEqual({
    reason: 'incremental',
    analyzed: 4,
    reused: 1,
    affectedOwners: ['src/features/orders', 'src/shared/fees', 'src/shared/totals'],
  });
  expect(cyclic.result.diagnostics.map((d) => d.code)).toEqual([
    'backend/line-limit',
    'backend/shared-cycle',
  ]);
  files['features/stock/count.ts'] = 'export const count = 3;';
  expect(check().stats).toMatchObject({ analyzed: 1, reused: 4 });
  files['shared/fees/fee.ts'] = 'export const fee=2;';
  expect(check().result.diagnostics).toEqual([]);
});

it('falls back for additions, deletions, renames, alias configuration and global declarations', () => {
  const { files, check } = fixture();
  check();
  files['features/customers/new.ts'] = 'export const id=2;';
  expect(check().stats).toMatchObject({ reason: 'file-set', reused: 0 });
  delete files['features/customers/new.ts'];
  expect(check().stats.reason).toBe('file-set');
  files['features/stock/other.ts'] = files['features/stock/count.ts']!;
  delete files['features/stock/count.ts'];
  expect(check().stats.reason).toBe('file-set');
  expect(check({ paths: { '@fees': ['src/shared/fees'] } }).stats.reason).toBe('configuration');
  files['types.d.ts'] = 'declare const x:number;';
  check();
  files['types.d.ts'] = 'declare const x:string;';
  expect(check().stats).toMatchObject({ reason: 'configuration', reused: 0 });
  expect(check({ packageTargets: () => undefined }).stats.reason).toBe('unsupported');
});

it.each(['import(value)', "import './missing';", 'export const broken = ;'])(
  'does not reuse unknown dependencies or syntax with %s',
  (source) => {
    const { files, check } = fixture();
    check();
    files['features/stock/count.ts'] = source;
    expect(check().stats).toMatchObject({ reason: 'incomplete', analyzed: 5, reused: 0 });
    files['features/stock/count.ts'] = 'export const count = 9;';
    expect(check().stats).toMatchObject({ reason: 'incomplete', analyzed: 5, reused: 0 });
    expect(check().stats).toMatchObject({ reason: 'unchanged', analyzed: 0, reused: 5 });
  },
);

it('revalidates relations and imported field groups across resource declarations', () => {
  const { files, check } = fixture();
  files['features/orders/fields/money.fields.ts'] =
    "export default { total: { type:'integer', unique:true } };";
  files['features/orders/orders.resource.ts'] =
    "import money from './fields/money.fields'; export default {id:'orders',fields:{id:{type:'uuid',primary:true}, ...money},operations:{read:{policy:'staff'}}};";
  files['features/payments/payments.resource.ts'] =
    "export default {id:'payments',fields:{id:{type:'uuid',primary:true}, amount:{type:'integer',references:'orders.total'}},operations:{read:{policy:'staff'}}};";
  expect(check().result.diagnostics).toEqual([]);
  files['features/orders/fields/money.fields.ts'] = "export default { total: { type:'integer' } };";
  const { stats, result } = check();
  expect(stats).toMatchObject({ reason: 'incremental', analyzed: 4, reused: 4 });
  expect(result.diagnostics[0]?.code).toBe('backend/relation');
});

it('exposes independent parser and compiler counters for repeated graph inspections', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ownership-edit-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  for (const [path, source] of Object.entries(chain)) {
    const file = join(root, 'src', path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, source);
  }
  const stats: ImpactCacheStats[] = [];
  const inspect = () => loadProjectImpact(root, undefined, { onStats: (info) => stats.push(info) });
  await inspect();
  await writeFile(join(root, 'src/shared/fees/fee.ts'), 'export const fee=3;');
  const warm = await inspect();
  expect(stats.at(-1)).toMatchObject({
    parsed: 1,
    reused: 4,
    analysis: { reason: 'incremental', analyzed: 4, reused: 1 },
  });
  expect(warm).toEqual(await loadProjectImpact(root, undefined, { cache: 'off' }));
});
