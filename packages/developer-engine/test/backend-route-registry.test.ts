import { expect, it, vi } from 'vitest';
import { compileBackend } from '../src/backend/compiler.js';
import { registeredRoutes } from '../src/backend/route-registry.js';

const owner = 'src/features/orders';
const cancelOwner = owner + '/operations/cancel';
const alias = {
  access: 'managed',
  operation: 'orders.cancel',
  method: 'POST',
  path: '/api/orders/:id/void',
};
const external = { access: 'external', owner: 'orders', method: 'POST', path: '/hooks/payments' };
const sample = compileBackend([
  {
    path: owner + '/orders.resource.ts',
    source:
      "export default {id:'orders',fields:{id:{type:'uuid',primary:true}}," +
      "operations:{list:{policy:'reader'},read:{policy:'reader'},create:{policy:'staff'}," +
      "update:{policy:'staff'},delete:{policy:'lead'},cancel:{policy:'orders-lead'}}};",
  },
  { path: cancelOwner + '/cancel.action.ts', source: "export const name='cancel';" },
]);
if (!sample.model) throw new Error('Expected Orders to compile.');
const model = sample.model;

it('keeps CRUD with the feature and custom operations with their implementation directory', () => {
  const routes = registeredRoutes(model);
  expect(routes).toHaveLength(6);
  expect(
    routes.filter((r) => r.owner === owner).map((r) => r.access === 'managed' && r.operation),
  ).toEqual(['orders.list', 'orders.read', 'orders.create', 'orders.update', 'orders.delete']);
  expect(routes.every((r) => r.access === 'managed' && r.canonical)).toBe(true);
  expect(routes.at(-1)).toEqual({
    access: 'managed',
    method: 'POST',
    path: '/api/orders/:id/cancel',
    owner: cancelOwner,
    operation: 'orders.cancel',
    policy: 'orders-lead',
    canonical: true,
  });
});

it('derives managed metadata without turning independently hosted routes into bindings', () => {
  const read = { ...alias, operation: 'orders.read', method: 'GET', path: '/api/history/:id' };
  const routes = registeredRoutes(model, [alias, read, external]);
  expect(routes.slice(6)).toEqual([
    { ...alias, owner: cancelOwner, policy: 'orders-lead', canonical: false },
    { ...read, owner, policy: 'reader', canonical: false },
    { ...external, owner },
  ]);
  expect(registeredRoutes(model)).toHaveLength(6);
});

it('accepts disjoint paths and independent methods on the same path', () => {
  const routes = registeredRoutes(model, [
    external,
    { ...external, method: 'GET' },
    { ...alias, path: '/api/orders/:id/request-approval' },
    { ...alias, path: '/api/orders/:id/request-refund' },
  ]);
  expect(routes).toHaveLength(10);
});

it.each([
  [alias, alias],
  [external, external],
  [{ ...alias, path: '/api/orders/:id/cancel' }],
  [{ ...external, path: '/api/orders/latest/cancel' }],
  [{ ...external, method: 'GET', path: '/api/orders/current' }],
  [
    { ...alias, path: '/api/cancel/:id/confirm' },
    { ...external, path: '/api/cancel/today/:id' },
  ],
  [
    { ...external, path: '/hooks/:id/paid' },
    { ...external, path: '/hooks/today/:id' },
  ],
])('rejects same-method collisions across custom and canonical registrations', (...routes) => {
  expect(() => registeredRoutes(model, routes)).toThrow(/Duplicate or overlapping route/);
});

it('checks canonical collisions even in programmatically constructed models', () => {
  const duplicate = structuredClone(model);
  const operations = duplicate.resources[0]!.operations;
  operations['mirror'] = { ...operations['read']! };
  expect(() => registeredRoutes(duplicate)).toThrow(/Duplicate or overlapping route/);
  operations['mirror'].path = '/api/orders/current';
  expect(() => registeredRoutes(duplicate)).toThrow(/Duplicate or overlapping route/);
});

it('prevents a hand-built owner or action name from escaping its feature', () => {
  const invalid = structuredClone(model);
  const resource = invalid.resources[0]!;
  resource.id = '../billing';
  expect(() => registeredRoutes(invalid)).toThrow('Invalid route owner');
  resource.id = 'orders';
  resource.operations['../billing'] = resource.operations['read']!;
  expect(() => registeredRoutes(invalid)).toThrow('Invalid route operation');
});

it('rejects extra keys, missing references, changed policies and malformed JSON without coercion', () => {
  const unsupported: unknown[] = [
    null,
    {},
    alias,
    '[]',
    new Array<unknown>(1),
    [null],
    [false],
    [[alias]],
    [{ ...alias, canonical: true }],
    [{ ...alias, policy: 'public' }],
    [{ ...alias, owner: 'orders' }],
    [{ ...external, operation: 'orders.cancel' }],
    [{ ...external, owner: 'missing' }],
    [{ ...external, owner }],
    [{ ...external, owner: ['orders'] }],
    [{ ...alias, operation: 'orders.unknown' }],
    [{ ...alias, operation: ['orders.cancel'] }],
    [{ ...alias, access: 'public' }],
    [{ ...alias, method: 'GET' }],
    [{ ...alias, method: 'post' }],
    [{ ...external, method: 'PUT' }],
    [{ ...external, method: ['POST'] }],
    [{ ...alias, path: '/api/orders/void' }],
    [{ ...alias, operation: 'orders.create' }],
    [{ ...alias, path: '/other/orders/:id' }],
    [{ ...alias, path: ['/api/orders/:id/void'] }],
    [{ ...external, ['__proto__']: { owner: 'billing' } }],
  ];
  for (const input of unsupported) expect(() => registeredRoutes(model, input)).toThrow();
});

it('never evaluates accessors in place of route declarations', () => {
  const getter = vi.fn(() => 'orders');
  const route = Object.defineProperty({ ...external }, 'owner', { enumerable: true, get: getter });
  expect(() => registeredRoutes(model, [route])).toThrow();
  expect(getter).not.toHaveBeenCalled();
});

it('rejects reserved, ambiguous and nonliteral path shapes', () => {
  for (const path of [
    '/api/_admin',
    '/api/_admin/graph',
    '/api/_modules',
    '/api/_modules/auth/sign-in',
    '/admin',
    '/admin/users',
    '/:id/payments',
    '/api/:id/graph',
    '/api/orders/:id/:id',
    'hooks/x',
    '//example.org/orders',
    '/hooks//x',
    '/hooks/x/',
    '/hooks/../payments',
    '/hooks/%2f',
    '/hooks/a?x=1',
    '/hooks/a#part',
    '/hooks/order:id',
    '/hooks/:name',
    '/hooks/*',
    '/hooks/x\\y',
    '/hooks/x\n',
  ]) {
    expect(() => registeredRoutes(model, [{ ...external, path }]), path).toThrow();
  }
});

it('limits the number of additional registrations independently of canonical routes', () => {
  const routes = Array.from({ length: 256 }, (_, i) => ({
    ...external,
    path: '/hooks/event-' + i,
  }));
  expect(registeredRoutes(model, routes)).toHaveLength(262);
  expect(() => registeredRoutes(model, [...routes, external])).toThrow(/256/);
});

it('opts into a single literal trailing slash on specific aliases and external routes', () => {
  const list = {
    ...alias,
    operation: 'orders.list',
    method: 'GET',
    path: '/api/orders/',
    preserveTrailingSlash: true,
  };
  const read = { ...list, operation: 'orders.read', path: '/api/orders/:id/' };
  const other = { ...external, path: '/hooks/payments/', preserveTrailingSlash: true };
  expect(registeredRoutes(model, [list, read, other]).slice(6)).toEqual([
    { ...list, owner, policy: 'reader', canonical: false },
    { ...read, owner, policy: 'reader', canonical: false },
    { ...other, owner },
  ]);
  for (const duplicate of [list, read, { ...list, path: '/api/orders/latest/' }]) {
    expect(() => registeredRoutes(model, [list, read, duplicate])).toThrow(/overlapping/);
  }
  for (const path of [
    '/api/orders//',
    '/api//orders/',
    '/api/orders/../',
    '/api/orders/%2F/',
    '/api/orders/*/',
    '/api/_admin/',
    '/api/_modules/',
    '/api/',
    '/',
  ]) {
    expect(() => registeredRoutes(model, [{ ...list, path }]), path).toThrow();
  }
  for (const preserveTrailingSlash of [false, 1, 'true', undefined]) {
    expect(() => registeredRoutes(model, [{ ...list, preserveTrailingSlash }])).toThrow();
  }
  expect(() => registeredRoutes(model, [{ ...alias, preserveTrailingSlash: true }])).toThrow();
  expect(() => registeredRoutes(model, [{ ...alias, path: alias.path + '/' }])).toThrow();
  expect(() =>
    registeredRoutes(model, [{ ...external, path: '/', preserveTrailingSlash: true }]),
  ).toThrow();
});
