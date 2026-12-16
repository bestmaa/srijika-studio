import { expect, it } from 'vitest';
import { compileBackend } from '../src/backend/compiler.js';
import type { GatewayContract } from '../src/backend/gateway-contract.js';
import {
  backendIRSchema,
  checkIRBindings,
  createBackendIR,
  parseBackendIR,
  serializeBackendIR,
  type BackendIR,
} from '../src/backend/ir.js';
import { databaseSchema, planDatabase } from '../src/backend/postgres-plan.js';

function compile(mode: 'http' | 'native' = 'native', prefix = '') {
  const result = compileBackend([
    {
      path: 'src/features/orders/orders.resource.ts',
      source:
        prefix +
        `export default {
      id: 'orders',
      fields: {
        id: {type:'uuid',primary:true},
        member: {type:'uuid',references:'users.id'},
        class: {type:'text',private:true},
      },
      operations: {
        list: {policy:'staff'},
        create: {policy:'staff'},
        delete: {policy:'manager'},
        quote: {policy:'operator',input:{ grams: {type:'integer',required:true} }},
      },
    };`,
    },
    { path: 'src/features/orders/operations/quote/quote.action.ts', source: 'throw new Error();' },
    {
      path: 'src/features/users/users.resource.ts',
      source: "export default {id:'users',fields:{id:{type:'uuid',primary:true}},operations:{}};",
    },
  ]);
  if (!result.model) throw new Error(JSON.stringify(result.diagnostics));
  const gateway: GatewayContract = {
    mode,
    operations: ['orders.quote'],
    input: { grams: 'integer' },
    output: { cents: 'integer' },
    timeoutMs: 2000,
    concurrency: 2,
    manifest: 'gateways/private.manifest.json',
  };
  return {
    model: result.model,
    ir: createBackendIR(result.model, new Map([['shipping', gateway]])),
  };
}

it('publishes named requirements and typed inputs apart from deployment metadata', () => {
  const { ir, model } = compile();
  expect(backendIRSchema.$id).toBe('urn:srijika:backend:1');
  expect(ir.resources[0]?.operations['quote']).toStrictEqual({
    method: 'POST',
    path: '/api/orders/:id/quote',
    policy: 'operator',
    action: 'orders.quote',
    input: { grams: { type: 'integer', required: true } },
    success: 200,
  });
  expect(ir.resources[0]?.operations['create']?.success).toBe(201);
  expect(ir.resources[0]?.operations['delete']?.success).toBe(204);
  expect(ir.resources[0]?.fields['class']).toEqual({ type: 'text', private: true });
  expect(ir.requirements).toEqual({
    policies: ['manager', 'operator', 'staff'],
    actions: ['orders.quote'],
    gateways: ['shipping'],
    capabilities: ['actions', 'gateways', 'policies', 'record-locks', 'transactions'],
  });
  expect(serializeBackendIR(ir)).not.toMatch(/manifest|native|src\/|locations|\.ts"/u);
  expect(checkIRBindings(ir, ir.requirements)).toEqual([]);
  const missing = checkIRBindings(
    ir,
    { ...ir.requirements, actions: [], gateways: [], policies: ['staff', 'manager'] },
    model.locations,
  );
  expect(missing).toHaveLength(3);
  expect(missing.map((item) => item.id).sort()).toEqual(['operator', 'orders.quote', 'shipping']);
  for (const item of missing) {
    expect(item.path).toBe('orders/operation/quote');
    expect(item.location?.file).toBe('src/features/orders/orders.resource.ts');
    expect(item.location?.line).toBe(12);
  }
});

it('preserves routes, access and migrations across hosts and declaration order', () => {
  const first = compile();
  const second = compile('http', '// different source layout\n');
  expect(first.model.locations).not.toEqual(second.model.locations);
  const canonical = serializeBackendIR(first.ir);
  expect(serializeBackendIR(second.ir)).toBe(canonical);
  const wire = parseBackendIR(JSON.parse(canonical));
  expect(databaseSchema(wire)).toEqual(databaseSchema(first.model));
  expect(planDatabase(databaseSchema(first.model), databaseSchema(wire))).toEqual({
    sql: [],
    warnings: [],
  });
  second.ir.resources.reverse();
  second.ir.requirements.policies.reverse();
  const order = second.ir.resources[1]!;
  order.fields = Object.fromEntries(Object.entries(order.fields).reverse());
  expect(serializeBackendIR(second.ir)).toBe(canonical);
  const reordered = parseBackendIR(second.ir);
  expect(planDatabase(databaseSchema(first.model), databaseSchema(reordered)).sql).toEqual([]);
  expect(second.ir.resources[0]?.id).toBe('users');
});

it('keeps the compiler model and other generated documents independent', () => {
  const { ir, model } = compile();
  ir.resources[0]!.fields['member']!.references = 'users.bad';
  expect(model.resources[0]!.fields['member']!.references).toBe('users.id');
  expect(() => createBackendIR({ ...model, version: 2 } as unknown as typeof model)).toThrow(
    /version/,
  );
});

const malformed: [string, (ir: BackendIR) => void, RegExp][] = [
  [
    'reserved field',
    (ir) => Object.assign(ir.resources[0]!.fields, { constructor: { type: 'boolean' } }),
    /field\/constructor/,
  ],
  [
    'reserved operation',
    (ir) =>
      Object.assign(ir.resources[0]!.operations, {
        prototype: ir.resources[0]!.operations['create'],
      }),
    /operation\/prototype/,
  ],
  [
    'reserved input',
    (ir) =>
      Object.assign(ir.resources[0]!.operations['quote']!.input!, { prototype: { type: 'text' } }),
    /input\/prototype/,
  ],
  ['duplicate resource', (ir) => ir.resources.push(ir.resources[0]!), /Duplicate resource/],
  [
    'unknown field type',
    (ir) => Object.assign(ir.resources[0]!.fields['member']!, { type: 'int' }),
    /fields\/member\/type/,
  ],
  [
    'invalid relationship',
    (ir) => {
      ir.resources[0]!.fields['member']!.references = 'users.missing';
    },
    /orders\/field\/member/,
  ],
  [
    'leaked configuration',
    (ir) => Object.assign(ir.gateways['shipping']!, { url: 'https://example.org' }),
    /gateways\/shipping/,
  ],
  [
    'unbound gateway operation',
    (ir) => {
      ir.gateways['shipping']!.operations = ['orders.list'];
    },
    /unresolved action/,
  ],
  [
    'incorrect route',
    (ir) => {
      ir.resources[0]!.operations['quote']!.path = '/api/other';
    },
    /orders\/operation\/quote/,
  ],
  [
    'invalid action',
    (ir) => {
      delete ir.resources[0]!.operations['quote']!.action;
    },
    /invalid action/,
  ],
  ['missing policy', (ir) => ir.requirements.policies.pop(), /requirements.policies/],
  ['missing capability', (ir) => ir.requirements.capabilities.pop(), /requirements.capabilities/],
  ['unknown version', (ir) => Object.assign(ir, { version: 2 }), /version/],
  [
    'framework callback',
    (ir) => Object.assign(ir, { authenticate: () => true }),
    /authenticate|unexpected property/i,
  ],
];
it.each(malformed)('rejects %s', (_name, change, diagnostic) => {
  const { ir } = compile();
  change(ir);
  expect(() => parseBackendIR(ir)).toThrow(diagnostic);
  expect(() => serializeBackendIR(ir)).toThrow(diagnostic);
});
