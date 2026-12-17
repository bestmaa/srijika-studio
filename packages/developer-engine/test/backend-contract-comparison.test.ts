import { expect, it } from 'vitest';
import { breakingChanges, openApi, publicContract } from '../src/backend/public-contract.js';
import type { BackendOperation } from '../src/backend/model.js';

const contract = (input?: BackendOperation['input']) =>
  publicContract({
    resources: [
      {
        id: 'orders',
        fields: {
          id: { type: 'uuid', primary: true },
          amount: { type: 'integer', writable: true, required: true, filter: true },
          placed: { type: 'timestamp', writable: true },
          internal: { type: 'text', private: true },
        },
        operations: {
          list: { method: 'GET', path: '/api/orders', policy: 'staff' },
          create: { method: 'POST', path: '/api/orders', policy: 'staff' },
          preview: {
            method: 'POST',
            path: '/api/orders/:id/preview',
            policy: 'staff',
            ...(input && { input }),
          },
        },
      },
    ],
  });
const optional = { type: 'text' } as const;
const required = { type: 'integer', required: true } as const;

it('distinguishes reordered and relaxed inputs from incompatible action changes', () => {
  const before = contract({ note: optional, count: required });
  expect(
    breakingChanges(before, contract({ count: required, extra: optional, note: optional })),
  ).toEqual([]);
  expect(breakingChanges(before, contract({ count: { type: 'integer' }, note: optional }))).toEqual(
    [],
  );
  for (const [next, reason] of [
    [contract({ count: required }), 'Input removed: note'],
    [contract({ note: { type: 'integer' }, count: required }), 'Input type changed: note'],
    [
      contract({ note: { ...optional, required: true }, count: required }),
      'Required input added: note',
    ],
    [
      contract({ note: optional, count: required, subtotal: required }),
      'Required input added: subtotal',
    ],
  ] as const)
    expect(breakingChanges(before, next)).toEqual([
      { resource: 'orders', operations: ['preview'], reason },
    ]);
  expect(breakingChanges(contract(), before)).toMatchObject([
    { reason: 'Unrestricted input replaced by declared fields' },
  ]);
});

it('reports newly required writes, response drift and disabled operations to existing consumers', () => {
  const old = contract();
  const next = contract();
  old.resources['orders']!.fields['amount']!.writable = false;
  const resource = next.resources['orders']!;
  resource.fields['total'] = { ...resource.fields['amount']! };
  resource.operations['list']!.policy = 'manager';
  delete resource.operations['preview'];
  expect(breakingChanges(old, next)).toEqual([
    { resource: 'orders', operations: ['list'], reason: 'Policy changed' },
    { resource: 'orders', operations: ['preview'], reason: 'Operation removed' },
    { resource: 'orders', operations: ['create'], reason: 'Required input added: amount' },
    { resource: 'orders', operations: ['list', 'create'], reason: 'New response field: total' },
    { resource: 'orders', operations: ['create'], reason: 'Required input added: total' },
  ]);
});

it('describes signed integers, UTC millisecond results, offset inputs and bounded pages in OpenAPI', () => {
  const spec = openApi(contract());
  const int32 = { type: 'integer', format: 'int32', minimum: -2147483648, maximum: 2147483647 };
  const record = {
    additionalProperties: false,
    properties: {
      amount: int32,
      placed: {
        format: 'date-time',
        pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$',
      },
    },
  };
  const content = (schema: unknown) => ({ content: { 'application/json': { schema } } });
  expect(spec.paths['/api/orders']).toMatchObject({
    get: {
      parameters: [
        { name: 'limit', schema: { minimum: 1, maximum: 100, default: 25 } },
        { name: 'offset', schema: { minimum: 0, maximum: Number.MAX_SAFE_INTEGER, default: 0 } },
        { name: 'filter.amount', schema: int32 },
      ],
      responses: {
        200: content({
          required: ['data', 'page'],
          additionalProperties: false,
          properties: { data: { items: record }, page: { additionalProperties: false } },
        }),
      },
    },
    post: {
      requestBody: content({
        required: ['amount'],
        properties: { amount: int32, placed: { format: 'date-time' } },
      }),
      responses: { 201: content({ properties: { data: record } }) },
    },
  });
  expect(JSON.stringify(spec)).not.toContain('internal');
});

it('only attributes lost search and write options to endpoints that accept them', () => {
  const next = contract();
  const amount = next.resources['orders']!.fields['amount']!;
  amount.filter = false;
  expect(breakingChanges(contract(), next)).toMatchObject([{ operations: ['list'] }]);
  amount.writable = false;
  expect(breakingChanges(contract(), next)).toMatchObject([{ operations: ['list', 'create'] }]);
  const previous = contract();
  for (const c of [next, previous]) {
    delete c.resources['orders']!.operations['list'];
    delete c.resources['orders']!.operations['create'];
  }
  expect(breakingChanges(previous, next)).toEqual([]);
});
