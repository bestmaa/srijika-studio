import { readStaticAdmin } from './static-admin.js';
import { Hono } from 'hono';
import { resolve } from 'node:path';
import { inspectBackend } from './compiler.js';
import {
  adapterVersion,
  loadRuntimeBindings,
  type AdapterContext,
  type BackendAdapter,
} from './adapter.js';
import { startAdapterRuntime } from './adapter-runtime.js';
import type { BackendModel } from './model.js';
import type { RuntimeBindings } from './operation-types.js';

export { loadRuntimeBindings } from './adapter.js';

export function createHonoHost() {
  const app = new Hono();
  let runtime: AdapterContext | undefined;
  app.onError((error, c) =>
    error.name === 'AbortError'
      ? c.json({ error: 'Request cancelled.' }, 504)
      : c.json({ error: 'Operation failed.' }, 500),
  );
  app.all('/api/*', (c) => {
    if (!runtime || runtime.signal.aborted) return c.json({ error: 'Service closed.' }, 503);
    return runtime.dispatch(c.req.raw);
  });
  const adapter: BackendAdapter = {
    version: adapterVersion,
    capabilities: ['sessions', 'gateways'],
    start(context) {
      if (runtime) throw new Error('The host has already started.');
      runtime = context;
      return Promise.resolve();
    },
    close() {
      runtime = undefined;
      return Promise.resolve();
    },
  };
  return { app, adapter };
}

export async function createBackendHttpApp(
  root: string,
  model: BackendModel,
  bindings: RuntimeBindings,
) {
  const { app, adapter } = createHonoHost();
  const { service, close } = await startAdapterRuntime(root, bindings, adapter, {}, model);
  return { app, ...service, close };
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
  const directory = process.env['SRIJIKA_ADMIN_DIST'];
  const assets =
    directory && bindings.admin && process.env['SRIJIKA_ADMIN_ENABLED'] !== 'false'
      ? await readStaticAdmin(directory)
      : undefined;
  const { app, close } = await createBackendHttpApp(project, compiled.model, bindings);
  if (assets) app.all('*', (c) => assets(c.req.raw) ?? c.notFound());
  try {
    const { serve } = await import('@hono/node-server');
    const server = serve({
      fetch: app.fetch,
      overrideGlobalObjects: false,
      port,
      hostname: process.env['HOST'] ?? '127.0.0.1',
    });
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
