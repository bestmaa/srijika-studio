import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Client } from 'pg';
import { expect, vi } from 'vitest';
import { inspectBackend } from '../src/backend/compiler.js';
import { createBackendHttpApp, loadRuntimeBindings } from '../src/backend/http.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import { createServiceWorkspace } from '../src/backend/workspace.js';
import { bounded, prepare, release, tokens, withOrders, type Call } from './rust-operations.js';
import { withPostgres } from './rust-postgres.js';

interface Options {
  body?: object;
  cookie?: string;
  headers?: Record<string, string>;
}

export function check(actual: unknown, expected: unknown, label: string) {
  // Never print credential-bearing responses or audit rows, including on failure.
  expect(isDeepStrictEqual(actual, expected), label).toBe(true);
}

function session(headers: Headers, active: boolean) {
  const cookies = headers.getSetCookie();
  expect(cookies.length).toBe(1);
  const [pair = '', ...flags] = cookies[0]!.split(/;\s*/);
  const shape = active ? /^sj_session=[a-f0-9]{64}$/ : /^sj_session=$/;
  expect(shape.test(pair), 'Session cookie format').toBe(true);
  const expected = [
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    'Secure',
    active ? 'Max-Age=28800' : 'Max-Age=0',
  ];
  check(flags.sort(), expected.sort(), 'Session cookie attributes');
  return pair;
}

export function host(origin: string, send: typeof fetch = bounded) {
  return async (route: string, status: number, options: Options = {}) => {
    const { body, cookie } = options;
    const path = route.startsWith('/') ? route : '/api/_modules/auth/' + route;
    const response = await send(origin + path, {
      headers: {
        ...(body && { origin, 'content-type': 'application/json' }),
        ...(cookie && { cookie }),
        ...options.headers,
      },
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    });
    expect(response.status, route).toBe(status);
    if (send === bounded) expect(response.headers.get('cache-control')).toContain('no-store');
    const login = route === 'sign-in';
    const issued =
      status === 200 && (login || route === 'sign-out') ? session(response.headers, login) : '';
    if (!issued) expect(response.headers.has('set-cookie'), route).toBe(false);
    if (status === 404) {
      await response.body?.cancel();
      return { body: undefined, cookie: issued };
    }
    expect(response.headers.get('content-type'), route).toMatch(/^application\/json\b/i);
    const result: unknown = await response.json().catch(() => {
      throw new Error('Invalid response from ' + route);
    });
    return { body: result, cookie: issued };
  };
}

export type Host = ReturnType<typeof host>;
export interface IdentityFixture {
  admin: Client;
  ts: Host;
  rust: Host;
  go?: Host;
  disabled: Host;
  external: Host;
  http: Call;
  direct: (run: (call: Call) => Promise<void>) => Promise<void>;
  setupPath: string;
  reader: string;
}

async function installOperations(api: string, example: string) {
  const feature = (name: string) => join('src/features', name, name + '.resource.ts');
  const action = 'src/features/orders/operations/cancel/cancel.action.ts';
  const server = join(api, 'srijika.server.ts');
  const manifest = 'srijika.bindings.json';
  const { routes } = JSON.parse(await readFile(join(example, manifest), 'utf8')) as {
    routes: unknown;
  };
  await mkdir(join(api, 'src/features/orders/operations/cancel'), { recursive: true });
  await mkdir(join(api, 'src/features/items'));
  await Promise.all([
    copyFile(join(example, feature('orders')), join(api, feature('orders'))),
    copyFile(join(example, feature('items')), join(api, feature('items'))),
    copyFile(server, join(api, 'starter.ts')),
    writeFile(join(api, manifest), JSON.stringify({ version: 1, routes })),
    writeFile(
      join(api, action),
      `import type { ActionContext } from '@srijika/cli/backend';
export async function cancel({ row, db, input }: ActionContext) {
  if (row['status'] === 'cancelled') return row;
  const cents = 100 + Math.trunc(Number(input['grams']) / 10);
  const result = await db.query(
    "UPDATE srijika_data.orders SET status='cancelled', shipping_cents=$1, cancel_count=COALESCE(cancel_count,0)+1 WHERE id=$2 RETURNING *",
    [cents, row['id']],
  );
  return result.rows[0]!;
}
`,
    ),
  ]);
  await writeFile(
    server,
    `import starter from './starter.ts';
import { cancel } from './${action}';
export default { ...starter, actions: { 'orders.cancel': cancel } };
`,
  );
}

export async function workspace(
  work: string,
  admin: Client,
  url: string,
  example?: string,
  install?: (root: string) => Promise<void>,
) {
  const root = join(work, 'shop');
  await createServiceWorkspace(root, 'postgres', ['admin']);
  const api = join(root, 'apps/api');
  if (example) await installOperations(api, example);
  await install?.(api);
  await planBackendMigration(api);
  await runBackendMigrations(api, 'apply', url);
  await admin.query(`
    GRANT USAGE ON SCHEMA srijika_data, srijika_meta TO orders_runtime;
    GRANT SELECT ON srijika_meta.migrations TO orders_runtime;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA srijika_data TO orders_runtime;
  `);
  return api;
}

export async function withIdentity(
  bin: string,
  run: (fixture: IdentityFixture) => Promise<void>,
  options: { operations?: boolean; go?: { prepare: typeof prepare; release: typeof release } } = {},
) {
  const work = await realpath(await mkdtemp(join(tmpdir(), 'managed-identity-')));
  try {
    const cwd = join(work, 'host');
    await mkdir(cwd);
    const example = await prepare(work);
    const rust = await release(example, work);
    const binary = options.go
      ? await options.go.release(await options.go.prepare(work), work)
      : rust;
    await withPostgres(work, bin, async ({ admin, runtime, url }) => {
      const api = await workspace(work, admin, url, options.operations ? example : undefined);
      vi.stubEnv('DATABASE_URL', runtime);
      vi.stubEnv('SRIJIKA_ADMIN_ENABLED', 'true');
      vi.stubEnv('SRIJIKA_LOCAL_HTTP', undefined);
      vi.stubEnv('SRIJIKA_ORIGIN', undefined);
      const bindings = await loadRuntimeBindings(api);
      const service = await createBackendHttpApp(api, (await inspectBackend(api)).model!, bindings);
      try {
        const ts = host('http://localhost', async (input, init) =>
          service.app.fetch(new Request(input, init)),
        );
        const config = { binary, cwd, url: runtime, tokens: tokens() };
        const reader = config.tokens.readerToken;
        const setupPath = join(api, '.srijika/owner-setup.txt');
        const managed = { ...config, managed: api };
        await withOrders(managed, 'http', async (http, active) => {
          await withOrders({ ...managed, admin: false }, 'http', async (_, off) => {
            await withOrders(config, 'http', async (_, custom) => {
              const verify = (primary: Host, peer?: Host) =>
                run({
                  http,
                  direct: (run) => withOrders(managed, 'direct', run),
                  ts,
                  admin,
                  setupPath,
                  reader,
                  rust: peer ?? primary,
                  ...(peer && { go: primary }),
                  disabled: host(off),
                  external: host(custom),
                });
              const primary = host(active);
              if (options.go)
                await withOrders({ ...managed, binary: rust }, 'http', (_, peer) =>
                  verify(primary, host(peer)),
                );
              else await verify(primary);
            });
          });
        });
      } finally {
        await service.close();
      }
    });
  } finally {
    vi.unstubAllEnvs();
    await rm(work, { recursive: true, force: true });
  }
}
