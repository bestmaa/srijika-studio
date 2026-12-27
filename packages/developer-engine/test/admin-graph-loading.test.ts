import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDispatcher } from '../src/backend/adapter-dispatch.js';
import { sourceAt } from '../src/backend/impact.js';
import type { BackendModel } from '../src/backend/model.js';
import { operatorGraph } from '../src/backend/operator-graph.js';
import type { RuntimeBindings } from '../src/backend/runtime-bindings.js';
import { loadBackendImpact } from '../src/backend/workspace-impact.js';

vi.mock(import('../src/backend/workspace-impact.js'), () => ({ loadBackendImpact: vi.fn() }));
const workspace = vi.mocked(loadBackendImpact);
const root = '/workspace';
const model: BackendModel = {
  version: 1,
  dependencies: [],
  locations: {},
  resources: [
    {
      id: 'orders',
      file: 'orders.resource.ts',
      fields: { note: { type: 'text' }, status: { type: 'text' } },
      operations: { list: { policy: 'view', method: 'GET', path: '/api/orders' } },
    },
  ],
};
const apps = ['seller', 'storefront'];
const source = {
  root,
  apiRoot: root,
  target: 'typescript',
  mode: 'managed',
  graph: {
    revision: 'workspace',
    nodes: apps.map((app) => ({
      id: 'screen/' + app,
      kind: 'screen' as const,
      app,
      label: app,
      location: sourceAt(app + '/page.tsx'),
    })),
    edges: apps.map((app) => ({
      from: 'screen/' + app,
      to: 'orders/client/list',
      reason: 'Uses published client',
      location: sourceAt(app + '/page.tsx'),
    })),
  },
} satisfies Awaited<ReturnType<typeof loadBackendImpact>>;

function graphRequests() {
  const bindings: RuntimeBindings = {
    authenticate: (request) => request.headers.get('authorization'),
    admin: {
      allow: (actor) => actor !== 'no-admin-access',
      graphApps: (actor) => {
        if (actor === 'no-graph-access') return false;
        if (actor === 'operations-only') return [];
        return typeof actor === 'string' && apps.includes(actor) ? [actor] : apps;
      },
    },
    routeAccess: (actor) => actor !== 'no-route-grants',
    policies: {
      view: ({ actor }) =>
        actor === 'no-policy-access'
          ? false
          : { readable: [actor === 'storefront' ? 'status' : 'note'] },
    },
  };
  const dispatch = createDispatcher(
    [],
    {
      authenticate: (request) => Promise.resolve(bindings.authenticate(request)),
      close: vi.fn(),
      execute: vi.fn(),
      moduleRequest: vi.fn(),
      transaction: vi.fn(),
      withinRecordScope: vi.fn(),
    },
    root,
    model,
    bindings,
  );
  return (actor?: string) => {
    const request = new Request('https://shop.example/api/_admin/graph', {
      headers: actor ? { authorization: actor } : {},
    });
    return dispatch(request, request.signal);
  };
}

beforeEach(() => {
  workspace.mockReset().mockResolvedValue(source);
});

afterEach(() => {
  vi.useRealTimers();
});

it('skips source loading when permissions exclude operations or screens', async () => {
  const send = graphRequests();
  workspace.mockRejectedValue(new Error('Workspace graph unavailable'));
  for (const actor of [undefined, 'no-admin-access', 'no-graph-access']) {
    const response = await send(actor);
    expect(response.status).toBe(403);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  }

  const empty = operatorGraph(source.graph, {}, apps);
  for (const actor of ['no-route-grants', 'no-policy-access']) {
    const response = await send(actor);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual(empty);
  }

  const response = await send('operations-only');
  expect(response.status).toBe(200);
  const view = (await response.json()) as ReturnType<typeof operatorGraph>;
  expect(view.nodes).toContainEqual({
    id: 'orders/operation/list',
    kind: 'operation',
    label: 'orders · list',
  });
  expect(view.nodes.some(({ kind }) => kind === 'screen')).toBe(false);
  expect(workspace).not.toHaveBeenCalled();
});

it('shares slow source loading and keeps actor projections separate throughout the cache lifetime', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'performance'] });
  const send = graphRequests();
  let finishLoad!: (graph: typeof source) => void;
  const loading = new Promise<typeof source>((resolve) => {
    finishLoad = resolve;
  });
  workspace.mockReturnValueOnce(loading);
  const seller = send('seller');
  await vi.advanceTimersByTimeAsync(0);
  expect(workspace).toHaveBeenCalledExactlyOnceWith(root);

  vi.advanceTimersByTime(2500);
  const storefront = send('storefront');
  await vi.advanceTimersByTimeAsync(0);
  expect(workspace).toHaveBeenCalledTimes(1);

  const empty = await send('no-route-grants');
  expect(await empty.json()).toEqual(operatorGraph(source.graph, {}, apps));

  finishLoad(source);
  const sellerResponse = await seller;
  const storefrontResponse = await storefront;
  expect(sellerResponse.status).toBe(200);
  expect(storefrontResponse.status).toBe(200);
  const sellerView = (await sellerResponse.json()) as ReturnType<typeof operatorGraph>;
  const storefrontView = (await storefrontResponse.json()) as ReturnType<typeof operatorGraph>;
  expect(
    sellerView.nodes
      .filter(({ kind }) => kind === 'screen' || kind === 'field')
      .map(({ id }) => id),
  ).toEqual(['orders/field/note', 'screen/seller/orders']);
  expect(
    storefrontView.nodes
      .filter(({ kind }) => kind === 'screen' || kind === 'field')
      .map(({ id }) => id),
  ).toEqual(['orders/field/status', 'screen/storefront/orders']);
  expect(storefrontView.revision).not.toBe(sellerView.revision);

  vi.advanceTimersByTime(1999);
  expect(await (await send('seller')).json()).toEqual(sellerView);
  expect(await (await send('storefront')).json()).toEqual(storefrontView);
  expect(workspace).toHaveBeenCalledTimes(1);

  vi.advanceTimersByTime(1);
  workspace.mockResolvedValueOnce({ ...source, graph: { ...source.graph, edges: [] } });
  const refreshed = (await (await send('seller')).json()) as ReturnType<typeof operatorGraph>;
  expect(refreshed.nodes.some(({ kind }) => kind === 'screen')).toBe(false);
  expect(refreshed.revision).not.toBe(sellerView.revision);
  expect(workspace).toHaveBeenCalledTimes(2);
});

it('returns a private failure for a failed source load and retries on the next request', async () => {
  const send = graphRequests();
  workspace.mockRejectedValueOnce(new Error('Workspace graph unavailable'));
  const failed = await send('seller');
  expect(failed.status).toBe(500);
  expect(failed.headers.get('cache-control')).toBe('private, no-store');
  expect(await failed.json()).toEqual({ error: 'Operation failed.' });

  const retried = await send('seller');
  expect(retried.status).toBe(200);
  expect(workspace).toHaveBeenCalledTimes(2);
});
