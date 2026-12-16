import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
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

function host(origin: string, send: typeof fetch = bounded) {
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
  disabled: Host;
  external: Host;
  direct: (run: (call: Call) => Promise<void>) => Promise<void>;
  setupPath: string;
  reader: string;
}

async function workspace(work: string, admin: Client, url: string) {
  const root = join(work, 'shop');
  await createServiceWorkspace(root, 'postgres', ['admin']);
  const api = join(root, 'apps/api');
  await planBackendMigration(api);
  await runBackendMigrations(api, 'apply', url);
  await admin.query(`
    GRANT USAGE ON SCHEMA srijika_data, srijika_meta TO orders_runtime;
    GRANT SELECT ON srijika_meta.migrations TO orders_runtime;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA srijika_data TO orders_runtime;
  `);
  return api;
}

export async function withIdentity(bin: string, run: (fixture: IdentityFixture) => Promise<void>) {
  const work = await realpath(await mkdtemp(join(tmpdir(), 'managed-rust-')));
  try {
    const cwd = join(work, 'host');
    await mkdir(cwd);
    const binary = await release(await prepare(work), work);
    await withPostgres(work, bin, async ({ admin, runtime, url }) => {
      const api = await workspace(work, admin, url);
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
        await withOrders(managed, 'http', async (_, active) => {
          await withOrders({ ...managed, admin: false }, 'http', async (_, off) => {
            await withOrders(config, 'http', async (_, custom) => {
              await run({
                direct: (run) => withOrders(managed, 'direct', run),
                ts,
                admin,
                setupPath,
                reader,
                rust: host(active),
                disabled: host(off),
                external: host(custom),
              });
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
