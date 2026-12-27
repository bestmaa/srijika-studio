import { adminCapabilities } from './admin.js';
import type { BackendImpactGraph, ImpactPart } from './impact.js';
import type { BackendModel } from './model.js';
import { operatorGraph } from './operator-graph.js';
import type { RuntimeBindings } from './runtime-bindings.js';
import type { createBackendService } from './service.js';
import { loadBackendImpact } from './workspace-impact.js';

type Service = Awaited<ReturnType<typeof createBackendService>>;
const headers = { 'cache-control': 'private, no-store' };
const noScreenConnections: ImpactPart = { nodes: [], edges: [] };

export function protectedRoutes(
  root: string,
  model: BackendModel,
  bindings: RuntimeBindings,
  service: Service,
) {
  let snapshot: { graph: BackendImpactGraph; until: number } | undefined;
  let pending: Promise<BackendImpactGraph> | undefined;
  async function workspaceGraph() {
    if (snapshot && performance.now() < snapshot.until) return snapshot.graph;
    pending ??= loadBackendImpact(root)
      .then(({ graph }) => {
        snapshot = { graph, until: performance.now() + 2000 };
        return graph;
      })
      .finally(() => {
        pending = undefined;
      });
    return pending;
  }
  const admin = bindings.admin;
  return async (request: Request, url: URL) => {
    const path = url.pathname;
    if (bindings.modules && path.startsWith('/api/_modules/')) {
      const response = await service.moduleRequest(request);
      const output = new Response(response.body, {
        status: response.status,
        headers: response.headers,
      });
      output.headers.set('cache-control', 'private, no-store');
      return output;
    }
    if (!admin || request.method !== 'GET') return;
    const graphPage = path === '/api/_admin/graph' && !!admin.graphApps;
    if (!graphPage && path !== '/api/_admin/capabilities') return;
    const actor = await service.authenticate(request);
    if (actor == null || (await admin.allow(actor)) !== true) {
      return Response.json(
        { error: graphPage ? 'Access denied.' : 'Administration access required.' },
        { status: 403, headers },
      );
    }
    if (graphPage) {
      const apps = await admin.graphApps!(actor);
      if (!apps) return Response.json({ error: 'Access denied.' }, { status: 403, headers });
      const { resources } = await adminCapabilities(
        model,
        bindings,
        actor,
        service.withinRecordScope,
      );
      const graph =
        apps.length && Object.keys(resources).length ? await workspaceGraph() : noScreenConnections;
      return Response.json(operatorGraph(graph, resources, apps), { headers });
    }
    const resource = url.searchParams.get('resource') ?? undefined;
    const id = url.searchParams.get('id') ?? undefined;
    if (
      (id && (!resource || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(id))) ||
      (resource && !model.resources.some((r) => r.id === resource))
    ) {
      return Response.json({ error: 'Unknown record or resource.' }, { status: 404, headers });
    }
    return Response.json(
      {
        ...(await adminCapabilities(
          model,
          bindings,
          actor,
          service.withinRecordScope,
          resource,
          id,
        )),
        ...(admin.manage && { canManage: (await admin.manage(actor)) === true }),
        canExplore: Boolean(admin.graphApps && (await admin.graphApps(actor))),
      },
      { headers },
    );
  };
}
