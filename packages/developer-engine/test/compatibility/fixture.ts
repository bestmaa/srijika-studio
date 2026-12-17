import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { serve } from '@hono/node-server';
import { vi } from 'vitest';
import { createNodeHost } from '../../../../examples/node-http/host.js';
import { startBackendAdapter, type RuntimeBindings } from '../../src/backend/adapter.js';
import { inspectBackend } from '../../src/backend/compiler.js';
import { createBackendHttpApp, loadRuntimeBindings } from '../../src/backend/http.js';
import { planBackendMigration, runBackendMigrations } from '../../src/backend/migrations.js';
import { createServiceWorkspace } from '../../src/backend/workspace.js';
import type { OrdersTarget } from './target.js';

const exec = promisify(execFile);
const fixtures = fileURLToPath(new URL('../../../../tests/fixtures/backend/', import.meta.url));

async function prepareOrders(shop: string, url: string) {
  await createServiceWorkspace(shop, 'postgres', ['admin']);
  const api = join(shop, 'apps/api');
  const orders = join(fixtures, 'orders');
  const feature = join(api, 'src/features/orders');
  const action = join(feature, 'operations/cancel');
  const source = await readFile(join(orders, 'orders.resource.ts'), 'utf8');
  await mkdir(action, { recursive: true });
  await mkdir(join(api, 'bin'));
  await writeFile(
    join(feature, 'orders.resource.ts'),
    source.replace('fields: {', "fields: {\n    internal_note: { type: 'text', private: true },"),
  );
  await copyFile(join(orders, 'cancel.mjs.in'), join(action, 'cancel.mjs'));
  await writeFile(join(action, 'cancel.action.ts'), "export { cancel } from './cancel.mjs';\n");
  await copyFile(join(orders, 'srijika.gateways.json'), join(api, 'srijika.gateways.json'));
  await copyFile(join(api, 'srijika.server.ts'), join(api, 'starter-policies.ts'));
  await copyFile(join(orders, 'srijika.server.ts.in'), join(api, 'srijika.server.ts'));
  await exec(process.env['SRIJIKA_TEST_CC'] ?? 'cc', [
    join(fixtures, 'shipping.c'),
    '-O2',
    '-o',
    join(api, 'bin/shipping'),
  ]);
  await planBackendMigration(api);
  await runBackendMigrations(api, 'apply', url);
  return api;
}

async function ordersBindings(
  api: string,
  editorToken: string,
  readerToken: string,
): Promise<RuntimeBindings> {
  const bindings = await loadRuntimeBindings(api);
  const read = ['GET /api/orders', 'GET /api/orders/:id'];
  const write = ['POST /api/orders', 'PATCH /api/orders/:id', 'POST /api/orders/:id/cancel'];
  return {
    ...bindings,
    authenticate(request) {
      const header = request.headers.get('authorization');
      if (header === 'Bearer ' + editorToken) return 'editor';
      if (header === 'Bearer ' + readerToken) return 'reader';
      return null;
    },
    routeAccess(actor, route) {
      if (actor === 'reader') return read.includes(route);
      if (actor === 'editor') return read.includes(route) || write.includes(route);
      return bindings.routeAccess?.(actor, route) ?? false;
    },
    policies: {
      ...bindings.policies,
      editor: ({ actor, operation }) => {
        if (!actor || actor === 'reader') return false;
        return operation === 'create' ? { where: { internal_note: 'staff only' } } : {};
      },
    },
  };
}

async function bootstrapOwner(api: string, target: OrdersTarget) {
  const url = target.baseUrl + '/api/_modules/auth/';
  const status = await fetch(url + 'status', {
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  await status.body?.cancel();
  if (!status.ok) throw new Error('Cannot start owner setup: ' + status.status);
  const setup = (await readFile(join(api, '.srijika/owner-setup.txt'), 'utf8')).trim();
  const { username, password } = target;
  const created = await fetch(url + 'bootstrap', {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password, setup }),
    signal: AbortSignal.timeout(10000),
  });
  await created.body?.cancel();
  if (!created.ok) throw new Error('Cannot create fixture owner: ' + created.status);
}

async function serveHono(
  api: string,
  bindings: RuntimeBindings,
  run: (baseUrl: string) => Promise<void>,
) {
  const { model, diagnostics } = await inspectBackend(api);
  if (!model) throw new Error(JSON.stringify(diagnostics));
  const service = await createBackendHttpApp(api, model, bindings);
  try {
    const server = serve({
      fetch: service.app.fetch,
      hostname: '127.0.0.1',
      port: 0,
      overrideGlobalObjects: false,
    });
    try {
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Missing fixture port');
      await run('http://127.0.0.1:' + address.port);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    await service.close();
  }
}

type OrdersHost = 'Hono' | 'Node HTTP';

async function serveOrders(
  api: string,
  host: OrdersHost,
  run: (target: OrdersTarget) => Promise<void>,
) {
  const editorToken = randomUUID(),
    readerToken = randomUUID();
  const bindings = await ordersBindings(api, editorToken, readerToken);
  async function verify(baseUrl: string) {
    const target = { baseUrl, username: 'owner', password: randomUUID(), editorToken, readerToken };
    await bootstrapOwner(api, target);
    await run(target);
  }
  if (host === 'Hono') return serveHono(api, bindings, verify);
  const node = createNodeHost();
  const service = await startBackendAdapter(api, bindings, node.adapter);
  try {
    await verify(node.origin());
  } finally {
    await service.close();
  }
}

export async function withOrdersFixture(
  host: OrdersHost,
  run: (target: OrdersTarget) => Promise<void>,
): Promise<void> {
  const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
  if (!bin) throw new Error('Set SRIJIKA_TEST_POSTGRES_BIN to the PostgreSQL binaries directory.');
  const root = await realpath(await mkdtemp(join(tmpdir(), 'srijika-contract-')));
  const pg = join(root, 'pg');
  const ctl = join(bin, 'pg_ctl');
  // The only socket is inside the private data directory.
  const url = 'postgresql://postgres@/postgres?host=' + encodeURIComponent(pg);
  try {
    await exec(join(bin, 'initdb'), ['-D', pg, '-U', 'postgres', '-A', 'trust', '--no-locale']);
    await exec(ctl, [
      '-D',
      pg,
      '-l',
      join(root, 'postgres.log'),
      '-o',
      "-c listen_addresses='' -k .",
      '-w',
      'start',
    ]);
    vi.stubEnv('DATABASE_URL', url);
    vi.stubEnv('SRIJIKA_ADMIN_ENABLED', 'true');
    vi.stubEnv('SRIJIKA_LOCAL_HTTP', undefined);
    const api = await prepareOrders(join(root, 'shop'), url);
    await serveOrders(api, host, run);
  } finally {
    vi.unstubAllEnvs();
    if (existsSync(join(pg, 'postmaster.pid'))) await exec(ctl, ['-D', pg, '-w', 'stop']);
    await rm(root, { recursive: true, force: true });
  }
}
