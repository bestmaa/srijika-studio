import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { startBackendAdapter } from '../src/backend/adapter.js';
import { inspectBackend } from '../src/backend/compiler.js';
import { initializeBackend } from '../src/backend/database.js';
import { exportBackend } from '../src/backend/export.js';
import { createBackendHttpApp, createHonoHost, loadRuntimeBindings } from '../src/backend/http.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';

const handler = 'src/features/orders/operations/cancel/handler.ts';
const access = 'src/shared/access/index.ts';
const manifest = {
  version: 1,
  targets: {
    typescript: {
      actions: { 'orders.cancel': { file: handler, symbol: 'revoke' } },
      policies: { staff: { file: access, symbol: 'employee' } },
      providers: { authenticate: { file: access, symbol: 'authenticate' } },
    },
  },
  routes: [
    { access: 'managed', method: 'GET', path: '/api/purchases/:id', operation: 'orders.read' },
    { access: 'managed', method: 'POST', path: '/api/orders/:id/void', operation: 'orders.cancel' },
    { access: 'external', method: 'POST', path: '/hooks/other', owner: 'orders' },
    { access: 'external', method: 'POST', path: '/api/reminders', owner: 'orders' },
  ],
};
const orders = `export default {
  id: 'orders',
  fields: {
    id: { type: 'uuid', primary: true },
    changes: { type: 'integer' },
    department: { type: 'text', private: true },
  },
  operations: { read: { policy: 'staff' }, cancel: { policy: 'staff' } },
} as const;
`;
const action = `import type { ActionContext } from '@srijika/cli/backend';
export async function revoke({ db, row }: ActionContext) {
  const { rows } = await db.query(
    'UPDATE srijika_data_orders SET changes = changes + 1 WHERE id = $1 RETURNING *',
    [row['id']],
  );
  return rows[0]!;
}
`;
const policy = `import type { Call } from '@srijika/cli/backend';
export function authenticate(request: Request) {
  return request.headers.get('authorization');
}
export function identify() { return 'custom'; }
export function employee({ actor, operation }: Call) {
  if (!actor || (actor === 'reader' && operation !== 'read')) return false;
  return { where: { department: 'floor' } };
}
`;
const server = `import { revoke } from './${handler}';
import { authenticate, employee, identify } from './${access}';
export default { authenticate, providers: { identify }, actions: { revoke }, policies: { employee } };
`;

async function project(config: unknown = manifest) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'srijika-bindings-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await initializeBackend(root, 'sqlite');
  await Promise.all(
    [handler, access].map((file) => mkdir(join(root, dirname(file)), { recursive: true })),
  );
  await Promise.all([
    writeFile(join(root, 'package.json'), '{"type":"module"}'),
    writeFile(join(root, 'srijika.bindings.json'), JSON.stringify(config)),
    writeFile(join(root, 'src/features/orders/orders.resource.ts'), orders),
    writeFile(join(root, handler), action),
    writeFile(join(root, access), policy),
    writeFile(join(root, 'srijika.server.ts'), server),
  ]);
  const { model, diagnostics } = await inspectBackend(root);
  expect(diagnostics).toEqual([]);
  if (!model) throw new Error('Expected a compiled Orders resource.');
  return { root, model };
}

async function start(config: unknown = manifest) {
  const { root, model } = await project(config);
  await planBackendMigration(root);
  await runBackendMigrations(root, 'apply');
  const api = await createBackendHttpApp(root, model, {
    ...(await loadRuntimeBindings(root)),
    modules: (_request, _db, { routes }) =>
      Promise.resolve(Response.json(routes?.map(({ code }) => code).sort())),
    routeAccess(actor, route) {
      if (actor === 'slash-only') return route === 'POST /api/orders/:id/void/';
      if (actor === 'alias-only') return route === 'POST /api/orders/:id/void';
      if (actor === 'canonical-only') return route === 'POST /api/orders/:id/cancel';
      return true;
    },
  });
  onTestFinished(() => api.close());
  const id = randomUUID(),
    other = randomUUID();
  await api.transaction((db) =>
    db.query(
      "INSERT INTO srijika_data_orders (id, department, changes) VALUES ($1, 'floor', 0), ($2, 'office', 0)",
      [id, other],
    ),
  );
  const get = (path: string) => api.app.request(path, { headers: { authorization: 'reader' } });
  const post = (path: string, authorization = 'manager') =>
    api.app.request(path, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: '{}',
    });
  return { root, api, id, other, get, post };
}

it('dispatches managed aliases and canonical routes through the same named callbacks', async () => {
  const { id, other, get, post } = await start();
  const path = '/api/orders/' + id;
  for (const route of [path, '/api/purchases/' + id]) {
    const response = await get(route);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { id, changes: 0 } });
  }
  expect((await get('/api/purchases/' + other)).status).toBe(404);
  expect((await post('/api/orders/' + other + '/void')).status).toBe(404);
  for (const [suffix, changes] of [
    ['/void', 1],
    ['/cancel', 2],
  ] as const) {
    const response = await post(path + suffix);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { id, changes } });
  }
  expect(await (await get(path)).json()).toEqual({ data: { id, changes: 2 } });
});

it('checks alias and canonical permissions, including direct operations and private rows', async () => {
  const { api, id, other, get, post } = await start();
  const path = '/api/orders/' + id;
  const call = { resource: 'orders', operation: 'cancel', id };
  for (const actor of ['alias-only', 'canonical-only', 'reader']) {
    expect((await post(path + '/void', actor)).status).toBe(403);
  }
  for (const actor of ['alias-only', 'reader']) {
    expect((await post(path + '/cancel', actor)).status).toBe(403);
    await expect(api.execute({ ...call, actor })).rejects.toMatchObject({ status: 403 });
  }
  await expect(api.execute({ ...call, id: other, actor: 'manager' })).rejects.toMatchObject({
    status: 404,
  });
  for (const route of ['/hooks/other', '/api/reminders', path + '/unknown']) {
    expect((await post(route)).status).toBe(404);
  }
  expect(await (await get(path)).json()).toEqual({ data: { id, changes: 0 } });
  expect(await api.execute({ ...call, actor: 'canonical-only' })).toEqual({
    data: { id, changes: 1 },
  });
});

it('offers only managed routes to the module permission editor', async () => {
  const { get } = await start();
  const routes = await get('/api/_modules/roles/routes');
  expect(routes.status).toBe(200);
  expect(await routes.json()).toEqual([
    'GET /api/orders/:id',
    'GET /api/purchases/:id',
    'POST /api/orders/:id/cancel',
    'POST /api/orders/:id/void',
  ]);
});

it('does not start the host or fall back to legacy callback keys for explicit bindings', async () => {
  const { root } = await project();
  const bindings = await loadRuntimeBindings(root);
  const { adapter } = createHonoHost();
  const begin = vi.spyOn(adapter, 'start');
  await expect(
    startBackendAdapter(
      root,
      {
        ...bindings,
        actions: { 'orders.cancel': () => Promise.resolve({}) },
      },
      adapter,
    ),
  ).rejects.toThrow(/revoke/);
  await expect(
    startBackendAdapter(
      root,
      {
        ...bindings,
        policies: { staff: () => ({}) },
      },
      adapter,
    ),
  ).rejects.toThrow(/employee/);
  expect(begin).not.toHaveBeenCalled();
});

it('resolves the selected authentication provider without falling back to the default', async () => {
  const custom = structuredClone(manifest);
  custom.targets.typescript.providers.authenticate.symbol = 'identify';
  const { root, model } = await project(custom);
  const bindings = await loadRuntimeBindings(root);
  await expect(createBackendHttpApp(root, model, { ...bindings, providers: {} })).rejects.toThrow(
    /identify/,
  );
  const api = await createBackendHttpApp(root, model, bindings);
  onTestFinished(() => api.close());
  const request = new Request('https://shop.example/api/orders', {
    headers: { authorization: 'default' },
  });
  expect(await api.authenticate(request)).toBe('custom');
});

it('fails closed when the selected target has no bindings', async () => {
  const { root } = await project();
  const { model, diagnostics } = await inspectBackend(root, 'rust');
  expect(model).toBeNull();
  expect(
    diagnostics.some(
      (entry) => entry.file === 'srijika.bindings.json' && /rust/i.test(entry.message),
    ),
  ).toBe(true);
});

it('preserves edited handwritten handlers when exporting the contract again', async () => {
  const { root } = await project();
  const first = await exportBackend(root);
  const edited = action.replace('changes + 1', 'changes + 2');
  await writeFile(join(root, handler), edited);
  const next = await exportBackend(root, first.directory + '/contract.json');
  expect(next.breakingChanges).toEqual([]);
  expect(next.revision).toBe(first.revision);
  expect(await readFile(join(root, handler), 'utf8')).toBe(edited);
  expect(await readdir(dirname(join(root, handler)))).toEqual(['handler.ts']);
});

it('requires concrete named exports and the public shared entry', async () => {
  const { root } = await project();
  for (const stub of [
    'export default function revoke() {}',
    'export declare function revoke(): void;',
    '// export function revoke() {}',
    "export const revoke = 'not a callback';",
  ]) {
    await writeFile(join(root, handler), stub);
    const result = await inspectBackend(root);
    expect(result.model).toBeNull();
    expect(result.diagnostics[0]?.message).toContain('Missing implementation symbol revoke');
  }
  await writeFile(join(root, handler), action);
  const privateEntry = 'src/shared/access/policy.ts';
  const update = structuredClone(manifest);
  update.targets.typescript.policies.staff.file = privateEntry;
  await writeFile(join(root, privateEntry), policy);
  await writeFile(join(root, 'srijika.bindings.json'), JSON.stringify(update));
  expect((await inspectBackend(root)).diagnostics[0]?.message).toContain('outside the owner');
});

it('rejects ambiguous callback names before starting a TypeScript host', async () => {
  const { root } = await project();
  const other = 'src/features/orders/operations/return/handler.ts';
  await mkdir(join(root, dirname(other)), { recursive: true });
  await writeFile(join(root, other), action);
  const { typescript } = structuredClone(manifest.targets);
  const actions = { ...typescript.actions, 'orders.return': { file: other, symbol: 'revoke' } };
  const update = { ...manifest, targets: { typescript: { ...typescript, actions } } };
  await writeFile(join(root, 'srijika.bindings.json'), JSON.stringify(update));
  const result = await inspectBackend(root);
  expect(result.model).toBeNull();
  expect(result.diagnostics[0]?.message).toContain('Ambiguous callback revoke');
});

it('points at the exact invalid binding for the selected target without including JSON in the plan', async () => {
  const { root, model } = await project();
  expect(model.bindings).not.toHaveProperty('source');
  const updated = structuredClone(manifest);
  updated.targets.typescript.actions['orders.cancel'].symbol = 'missing';
  const filename = 'srijika.bindings.json';
  const targets = { rust: updated.targets.typescript, ...updated.targets };
  const invalid = JSON.stringify({ ...updated, targets }, null, 2).replaceAll('\n', '\r\n');
  await writeFile(join(root, filename), invalid);
  const report = await inspectBackend(root);
  const start = invalid.lastIndexOf('"missing"');
  const prefix = invalid.slice(0, start).split('\r\n');
  expect(report.diagnostics).toMatchObject([
    {
      file: filename,
      code: 'backend/bindings',
      line: prefix.length,
      column: prefix.at(-1)!.length + 1,
      start,
      end: start + 9,
    },
  ]);
  const selected = updated.targets.typescript;
  const body = JSON.stringify(
    { ...updated, targets: { typescript: { ...selected, actions: {} } } },
    null,
    2,
  );
  await writeFile(join(root, filename), body);
  const problem = (await inspectBackend(root)).diagnostics[0]!;
  expect(problem.code).toBe('backend/bindings');
  expect(problem.message).toContain('actions.orders.cancel');
  expect(body.slice(problem.start, problem.end)).toBe('{}');
});

it('matches exact trailing aliases, retains both grants and leaves published URLs unchanged', async () => {
  const alias = {
    ...manifest.routes[1],
    path: '/api/orders/:id/void/',
    preserveTrailingSlash: true,
  };
  const config = { ...manifest, routes: [alias] };
  const { root, id, other, get, post } = await start(config);
  const base = '/api/orders/' + id + '/void';
  for (const actor of ['slash-only', 'alias-only', 'canonical-only', 'reader']) {
    expect((await post(base + '/', actor)).status).toBe(403);
  }
  for (const wrong of [base, base + '//', base + '/nested', base + '/nested/']) {
    expect((await post(wrong)).status).toBe(404);
  }
  expect((await post('/api/orders/' + other + '/void/')).status).toBe(404);
  expect((await get(base + '/')).status).toBe(404);
  const accepted = await post(base + '/');
  expect(accepted.status).toBe(200);
  expect(accepted.headers.has('location')).toBe(false);
  expect(await accepted.json()).toEqual({ data: { id, changes: 1 } });
  const permissions: unknown = await (await get('/api/_modules/roles/routes')).json();
  expect(permissions).toContain('POST /api/orders/:id/void/');
  const out = await exportBackend(root);
  for (const file of ['contract.json', 'openapi.json', 'client.mjs']) {
    const text = await readFile(join(root, out.directory, file), 'utf8');
    expect(text).not.toContain('/void/');
    expect(text).toContain('/cancel');
  }
});
