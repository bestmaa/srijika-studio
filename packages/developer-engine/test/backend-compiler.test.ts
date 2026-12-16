import { expect, it } from 'vitest';
import { compileBackend } from '../src/backend/compiler.js';

const path = 'src/features/orders/orders.resource.ts';
const base = `export default {
  id:'orders',
  fields:{id:{type:'uuid',primary:true},total:{type:'integer'}},
  operations:{read:{policy:'staff'}}
} as const;`;

it('compiles a resource and known routes without loading application code', () => {
  const result = compileBackend([{ path, source: base }]);
  expect(result.diagnostics).toEqual([]);
  expect(result.model?.resources[0]?.operations['read']).toEqual({
    method: 'GET',
    path: '/api/orders/:id',
    policy: 'staff',
  });
  expect(result.model?.locations['orders/field/total']).toMatchObject({ file: path, line: 3 });
});

it.each([
  [base.replace("policy:'staff'", ''), 'Missing policy'],
  [base.replace("type:'integer'", "type:'other'"), 'Unknown field type'],
  [base.replace("type:'integer'", "type:'integer',references:'missing.id'"), 'compatible primary'],
  [base.replace("type:'integer'", "type:'integer',references:''"), 'compatible primary'],
  [base.replace('total:{', 'id:{'), 'Duplicate'],
  [base.replace("'orders'", 'process.exit()'), 'string literal'],
  ['throw new Error();\n' + base, 'literal default export'],
  [base.replace('read:{', 'cancel:{'), 'Missing action source'],
])('reports invalid declarations with a source location', (source, message) => {
  const result = compileBackend([{ path, source }]);
  expect(result.model).toBeNull();
  expect(result.diagnostics[0]?.message).toContain(message);
  expect(result.diagnostics[0]?.file).toBe(path);
});

it('enforces the authored budget at the first excess line', () => {
  const lines = Array.from({ length: 28 }, (_, i) => 'export const v' + i + ' = ' + i + ';');
  const source = '// header\n\n' + lines.join('\n');
  const file = 'src/shared/example/index.ts';
  expect(compileBackend([{ path: file, source }]).diagnostics).toEqual([]);
  expect(
    compileBackend([{ path: file, source: source + '\n// gap\nexport const extra = true;' }])
      .diagnostics,
  ).toEqual([expect.objectContaining({ file, line: 32, code: 'backend/line-limit' })]);
});

it('resolves literal field groups in a deterministic order', () => {
  const group = {
    path: 'src/features/orders/fields/amount.fields.ts',
    source: "export default {total:{type:'integer'}};",
  };
  const input = {
    path,
    source:
      "import amount from './fields/amount.fields';\n" +
      base.replace("total:{type:'integer'}", '...amount'),
  };
  const first = compileBackend([group, input]);
  expect(first.model?.resources[0]?.fields['total']).toEqual({ type: 'integer' });
  expect(first.model?.locations['orders/field/total']?.file).toBe(group.path);
  expect(compileBackend([input, group])).toEqual(first);
});

it('rejects private imports and duplicate paths', () => {
  const a = { path, source: base };
  const result = compileBackend([
    a,
    a,
    {
      path: 'src/features/billing/billing.action.ts',
      source: "export { cancel } from '../orders/operations/cancel/cancel.action';",
    },
  ]);
  expect(result.diagnostics.map((d) => d.code)).toEqual(['backend/import', 'backend/path']);
});

it.each([
  "export const load = () => import('../orders/operations/cancel/cancel.action');",
  "import cancel = require('../orders/operations/cancel/cancel.action');",
  "export type Cancel = typeof import('../orders/operations/cancel/cancel.action');",
  "export const load = () => require('../orders/operations/cancel/cancel.action');",
])('validates owner boundaries for literal module references', (source) => {
  const path = 'src/features/billing/invoice.ts';
  expect(compileBackend([{ path, source }]).diagnostics).toEqual([
    expect.objectContaining({ file: path, code: 'backend/import', line: 1 }),
  ]);
});

it('requires shared entry points and rejects cycles across shared capabilities', () => {
  const source = (path: string, contents: string) => ({ path: 'src/' + path, source: contents });
  const fee = source('shared/fees/index.ts', "export * from './fee';");
  const privateFee = source('shared/fees/fee.ts', 'export const fee = 1;');
  const totals = source('shared/totals/index.ts', "export { fee } from '../fees';");
  const feature = source(
    'features/orders/cost.ts',
    "export { fee } from '../../shared/totals/index.js';",
  );
  expect(compileBackend([fee, privateFee, totals, feature]).diagnostics).toEqual([]);
  const deep = { ...feature, source: "export { fee } from '../../shared/fees/fee';" };
  expect(compileBackend([fee, privateFee, deep]).diagnostics).toEqual([
    expect.objectContaining({ file: feature.path, code: 'backend/import' }),
  ]);
  const cyclic = { ...privateFee, source: "export { fee } from '../totals';" };
  const cycles = compileBackend([fee, cyclic, totals]).diagnostics;
  expect(cycles.map((diagnostic) => diagnostic.code)).toEqual(['backend/shared-cycle']);
  expect(cycles[0]?.message).toContain('fees');
  const typeOnly = { ...privateFee, source: "export type { Fee } from '../totals';" };
  expect(compileBackend([fee, typeOnly, totals]).diagnostics).toEqual([]);
});
