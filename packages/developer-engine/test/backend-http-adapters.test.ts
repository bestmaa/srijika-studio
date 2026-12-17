import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createNodeHost } from '../../../examples/node-http/host.js';
import { startBackendAdapter, type RuntimeBindings } from '../src/backend/adapter.js';
import { prepareFixture } from '../src/backend/adapter-fixture.js';
import { runAdapterConformance, type AdapterSubject } from '../src/backend/adapter-test.js';
import { inspectBackend } from '../src/backend/compiler.js';
import { createHonoHost } from '../src/backend/http.js';
import { createBackendService } from '../src/backend/service.js';

type Host = 'Hono' | 'Node HTTP';

function subject(host: Host): AdapterSubject {
  if (host === 'Hono') {
    const { adapter, app } = createHonoHost();
    return { adapter, request: async (request) => app.fetch(request) };
  }
  const node = createNodeHost();
  let origin: string | undefined;
  return {
    adapter: node.adapter,
    async request(request) {
      // Retain the bound port so shutdown also probes the real socket.
      origin ??= node.origin();
      const { pathname, search } = new URL(request.url);
      return fetch(new Request(origin + pathname + search, request));
    },
  };
}

const bindings: RuntimeBindings = {
  authenticate: (request) => request.headers.get('authorization'),
  sessionActor: (request) =>
    Promise.resolve(request.headers.get('cookie') === 'role=staff' ? 'staff' : null),
  policies: {
    staff: ({ actor }) => (actor === 'staff' ? { where: { internal_note: 'private' } } : false),
  },
};
const headers = { authorization: 'staff', 'content-type': 'application/json' };

async function project() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'http-host-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await prepareFixture(root);
  return root;
}

async function start(root: string, host: Host, config: RuntimeBindings = bindings) {
  const client = subject(host);
  const service = await startBackendAdapter(root, config, client.adapter);
  onTestFinished(() => service.close());
  return (path: string, init?: RequestInit) =>
    client.request(new Request('https://shop.example/api/' + path, init));
}

describe.each(['Hono', 'Node HTTP'] as const)('%s adapter', (host) => {
  it('conforms to the public adapter contract with sessions and gateways', async () => {
    const result = await runAdapterConformance(
      {
        ...subject(host),
        probes: { gateways: { invoke: ({ id }) => Promise.resolve({ id }) } },
      },
      { required: ['sessions', 'gateways'] },
    );
    expect(result.cases.filter((test) => test.status === 'failed')).toEqual([]);
    expect(result.ok).toBe(true);
  }, 20000);

  it('refuses incomplete policies before starting either listener', async () => {
    const { adapter } = subject(host);
    const begin = vi.spyOn(adapter, 'start');
    await expect(
      startBackendAdapter(await project(), { ...bindings, policies: {} }, adapter),
    ).rejects.toThrow('Missing named policy: staff');
    expect(begin).not.toHaveBeenCalled();
  });

  it('keeps optional endpoints disabled and enforces request limits and origin checks', async () => {
    const send = await start(await project(), host);
    for (const path of ['_admin/capabilities', '_admin/graph', '_modules/auth/status']) {
      expect((await send(path, { headers })).status).toBe(404);
    }
    const post = (body: string, custom: HeadersInit = headers) =>
      send('orders', { method: 'POST', body, headers: custom });
    expect((await post('{')).status).toBe(400);
    expect((await post('{}', { ...headers, 'content-type': 'application/jsonp' })).status).toBe(
      415,
    );
    expect((await post('é'.repeat(524289))).status).toBe(413);
    const blocked = await post('{"note":"forged"}', {
      'content-type': 'application/json',
      cookie: 'role=staff',
      origin: 'https://elsewhere.example',
    });
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toEqual({ error: 'Origin denied.' });
    const list = await send('orders', { headers: { cookie: 'role=staff' } });
    expect(list.status).toBe(200);
    expect(list.headers.get('cache-control')).toBe('private, no-store');
    expect(await list.json()).toMatchObject({ data: [] });
  });

  it('keeps explicit credentials separate from cookie privileges', async () => {
    const sessionActor = vi.fn(bindings.sessionActor);
    const send = await start(await project(), host, {
      ...bindings,
      authenticate: (request) =>
        request.headers.get('authorization') === 'Bearer staff' ? 'staff' : null,
      sessionActor,
      admin: { allow: (actor) => actor === 'staff' },
    });
    const cookie = 'role=staff';
    for (const path of ['orders', '_admin/capabilities']) {
      const failed = await send(path, { headers: { cookie, authorization: 'Bearer unknown' } });
      expect(failed.status).toBe(403);
    }
    const token = await send('orders', { headers: { authorization: 'Bearer staff' } });
    expect(token.status).toBe(200);
    expect(sessionActor).not.toHaveBeenCalled();
    expect((await send('orders', { headers: { cookie } })).status).toBe(200);
    expect(sessionActor).toHaveBeenCalledOnce();
  });

  it('exposes only authorized operations and public fields to administration', async () => {
    const send = await start(await project(), host, {
      ...bindings,
      admin: { allow: (actor) => actor === 'staff', graphApps: () => [] },
      routeAccess: (_actor, route) => route === 'GET /api/orders',
    });
    for (const path of ['_admin/capabilities', '_admin/graph']) {
      const denied = await send(path, { headers: { authorization: 'reader' } });
      expect(denied.status).toBe(403);
      expect(denied.headers.get('cache-control')).toBe('private, no-store');
    }
    const capabilities = await send('_admin/capabilities?resource=orders', { headers });
    expect(capabilities.status).toBe(200);
    const data = (await capabilities.json()) as {
      resources: { orders: { operations: Record<string, unknown> } };
    };
    expect(Object.keys(data.resources.orders.operations)).toEqual(['list']);
    expect(JSON.stringify(data)).not.toContain('internal_note');
    const graph = await send('_admin/graph', { headers });
    expect(graph.status).toBe(200);
    const text = await graph.text();
    expect(text).toContain('orders/field/note');
    expect(text).toContain('orders/grant/list');
    expect(text).toContain('orders/contract/list');
    for (const hidden of [
      'orders/grant/create',
      'orders/contract/update',
      'src/features',
      '/policy/',
    ])
      expect(text).not.toContain(hidden);
    expect(text).not.toContain('internal_note');
  });

  it('forwards module requests, preserves separate cookies and rolls back denial', async () => {
    const cookies = ['first=one; Path=/; HttpOnly', 'second=two; Path=/; SameSite=Strict'];
    const effects: string[] = [];
    const send = await start(await project(), host, {
      ...bindings,
      async modules(request, db, hooks) {
        hooks.afterCommit(() => {
          effects.push('commit');
          return Promise.resolve();
        });
        hooks.afterRollback(() => {
          effects.push('rollback');
          return Promise.resolve();
        });
        const note = await request.text();
        await db.query('INSERT INTO srijika_data_orders (note,internal_note) VALUES ($1,$2)', [
          note,
          'private',
        ]);
        if (request.headers.get('authorization') !== 'staff') {
          return Response.json({ error: 'Denied.' }, { status: 403 });
        }
        const response = Response.json(
          { note, source: new URL(request.url).searchParams.get('source') },
          { status: 201 },
        );
        for (const cookie of cookies) response.headers.append('set-cookie', cookie);
        response.headers.set('x-receipt', 'created');
        return response;
      },
    });
    const path = '_modules/receipts?source=front%20desk';
    const denied = await send(path, { method: 'POST', body: 'discard' });
    expect(denied.status).toBe(403);
    expect(denied.headers.get('cache-control')).toBe('private, no-store');
    expect(denied.headers.getSetCookie()).toEqual([]);
    const response = await send(path, {
      method: 'POST',
      headers: { authorization: 'staff' },
      body: 'café',
    });
    expect(response.status).toBe(201);
    expect(response.headers.getSetCookie()).toEqual(cookies);
    expect(response.headers.get('x-receipt')).toBe('created');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ note: 'café', source: 'front desk' });
    expect((await send(path, { method: 'POST', body: 'x'.repeat(1024 * 1024 + 1) })).status).toBe(
      413,
    );
    expect(effects).toEqual(['rollback', 'commit']);
    expect(await (await send('orders', { headers })).json()).toMatchObject({
      data: [{ note: 'café' }],
    });
  });

  it('shares policy and projection with direct service calls on the same database', async () => {
    const root = await project();
    const service = await createBackendService(root, (await inspectBackend(root)).model!, bindings);
    const create = { resource: 'orders', operation: 'create', input: { note: 'direct' } };
    let direct: unknown;
    try {
      await expect(service.execute({ ...create, actor: null })).rejects.toMatchObject({
        status: 403,
      });
      const result = await service.execute({ ...create, actor: 'staff' });
      expect(result).toMatchObject({ data: { note: 'direct' } });
      expect(result.data).not.toHaveProperty('internal_note');
      direct = result.data;
    } finally {
      await service.close();
    }
    const send = await start(root, host);
    const list = await send('orders', { headers });
    const response = (await list.json()) as { data: unknown };
    expect(response.data).toEqual([direct]);
  });
});
