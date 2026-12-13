import { Hono } from 'hono';
import { loadBackendImpact } from './workspace-impact.js';
import { operatorGraph } from './operator-graph.js';
import { adminCapabilities } from './admin.js';
import { bodyLimit } from 'hono/body-limit';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { inspectBackend } from './compiler.js';
import type { BackendModel } from './model.js';
import { OperationError, type RuntimeBindings } from './operation-types.js';
import { createBackendService } from './service.js';

export async function createBackendHttpApp(
  root: string,
  model: BackendModel,
  bindings: RuntimeBindings,
) {
  const service = await createBackendService(root, model, bindings);
  const app = new Hono();
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: 1024 * 1024,
      onError: (c) => c.json({ error: 'Request too large.' }, 413),
    }),
  );
  app.onError((error, c) =>
    error instanceof OperationError
      ? c.json({ error: error.message }, error.status)
      : c.json({ error: 'Operation failed.' }, 500),
  );
  if (bindings.modules) {
    app.all('/api/_modules/*', async (c) => {
      c.header('cache-control', 'private, no-store');
      return service.moduleRequest(c.req.raw);
    });
  }
  if (bindings.admin)
    app.get('/api/_admin/capabilities', async (c) => {
      c.header('cache-control', 'private, no-store');
      const actor = await service.authenticate(c.req.raw);
      if (actor == null || !(await bindings.admin!.allow(actor)))
        return c.json({ error: 'Administration access required.' }, 403);
      const resource = c.req.query('resource');
      const id = c.req.query('id');
      if (
        (id && (!resource || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(id))) ||
        (resource && !model.resources.some((r) => r.id === resource))
      )
        return c.json({ error: 'Unknown record or resource.' }, 404);
      return c.json({
        ...(await adminCapabilities(
          model,
          bindings,
          actor,
          service.withinRecordScope,
          resource,
          id,
        )),
        ...(bindings.admin!.manage && {
          canManage: (await bindings.admin!.manage(actor)) === true,
        }),
        canExplore: Boolean(bindings.admin!.graphApps && (await bindings.admin!.graphApps(actor))),
      });
    });
  if (bindings.admin?.graphApps) {
    let snapshot: ReturnType<typeof loadBackendImpact> | undefined;
    let until = 0;
    app.get('/api/_admin/graph', async (c) => {
      c.header('cache-control', 'private, no-store');
      const actor = await service.authenticate(c.req.raw);
      if (actor == null || !(await bindings.admin!.allow(actor)))
        return c.json({ error: 'Access denied.' }, 403);
      const apps = await bindings.admin!.graphApps!(actor);
      if (!apps) return c.json({ error: 'Access denied.' }, 403);
      if (!snapshot || Date.now() >= until) {
        snapshot = loadBackendImpact(root);
        until = Date.now() + 2000;
      }
      const { graph } = await snapshot;
      const { resources } = await adminCapabilities(
        model,
        bindings,
        actor,
        service.withinRecordScope,
      );
      return c.json(operatorGraph(graph, resources, apps));
    });
  }
  for (const resource of model.resources)
    for (const [name, op] of Object.entries(resource.operations)) {
      app.on(op.method, op.path, async (c) => {
        if (bindings.sessionActor) {
          c.header('cache-control', 'private, no-store');
          const origin = c.req.header('origin');
          if (
            op.method !== 'GET' &&
            c.req.header('cookie') &&
            origin &&
            origin !== (process.env['SRIJIKA_ORIGIN'] || new URL(c.req.url).origin)
          )
            return c.json({ error: 'Origin denied.' }, 403);
        }
        const actor = await service.authenticate(c.req.raw);
        const id = c.req.param('id');
        let input: unknown;
        if (op.method === 'POST' || op.method === 'PATCH') {
          if (!c.req.header('content-type')?.toLowerCase().startsWith('application/json'))
            return c.json({ error: 'Expected application/json.' }, 415);
          try {
            input = await c.req.json<unknown>();
          } catch {
            return c.json({ error: 'Invalid JSON.' }, 400);
          }
        }
        const result = await service.execute({
          resource: resource.id,
          operation: name,
          actor,
          ...(id && { id }),
          input,
          signal: c.req.raw.signal,
          query: new URL(c.req.url).searchParams,
        });
        if (name === 'delete') return c.body(null, 204);
        return c.json(result, name === 'create' ? 201 : 200);
      });
    }
  return { app, ...service };
}

export async function loadRuntimeBindings(project: string): Promise<RuntimeBindings> {
  const fs = await SrijikaProjectFileSystem.open(project);
  for (const name of ['srijika.server.ts', 'srijika.server.mjs']) {
    if (!(await fs.isRegularFile(name))) continue;
    const url = pathToFileURL(fs.resolve(name));
    const entry: unknown = await import(url.href).catch((error: unknown) => {
      if (
        name.endsWith('.ts') &&
        error instanceof Error &&
        'code' in error &&
        error.code === 'ERR_UNKNOWN_FILE_EXTENSION' &&
        error.message.includes(fs.resolve(name))
      ) {
        throw new Error(
          'Use Node 22.18+ or enable --experimental-strip-types for srijika.server.ts.',
          { cause: error },
        );
      }
      throw error;
    });
    if (
      !entry ||
      typeof entry !== 'object' ||
      !('default' in entry) ||
      !entry.default ||
      typeof entry.default !== 'object' ||
      !('authenticate' in entry.default) ||
      !('policies' in entry.default) ||
      typeof entry.default.authenticate !== 'function' ||
      !entry.default.policies ||
      typeof entry.default.policies !== 'object'
    )
      throw new Error(
        name + ' must default-export runtime bindings with authenticate and policies.',
      );
    return entry.default as RuntimeBindings;
  }
  throw new Error('Expected srijika.server.ts or srijika.server.mjs in ' + project);
}

export async function serveBackend(root: string, port = 3000) {
  const project = resolve(root);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port.');
  const compiled = await inspectBackend(project);
  if (!compiled.model)
    throw new Error(
      compiled.diagnostics.map((d) => d.file + ':' + d.line + ' ' + d.message).join('\n'),
    );
  const bindings = await loadRuntimeBindings(project);
  const { app, close } = await createBackendHttpApp(project, compiled.model, bindings);
  const { serve } = await import('@hono/node-server');
  try {
    const server = serve({ fetch: app.fetch, port, hostname: process.env['HOST'] ?? '127.0.0.1' });
    server.once('close', () => {
      void close();
    });
    server.once('error', () => {
      void close();
    });
    return server;
  } catch (error) {
    await close();
    throw error;
  }
}
