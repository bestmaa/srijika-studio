import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, onTestFinished, vi } from 'vitest';
import { inspectBackend } from '../src/backend/compiler.js';
import { initializeBackend } from '../src/backend/database.js';
import { createBackendHttpApp, loadRuntimeBindings } from '../src/backend/http.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import { applyFeatures, planFeatures } from '../src/backend/modules/features.js';

export const business = ['payments', 'subscriptions', 'messaging'];
export const games = ['leaderboard', 'rewards', 'lobby'];
export async function services(names: string[]) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'service-modules-')));
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });
  await initializeBackend(root, 'sqlite');
  const plan = await planFeatures(root, names);
  expect(plan.blockers).toEqual([]);
  for (const name of names.filter((item) => business.includes(item)))
    expect(plan.providers).toContainEqual(expect.stringContaining(name));
  await applyFeatures(root, names, plan.planId!);
  return root;
}

export async function signedIn(names: string[]) {
  const root = await services(names);
  await planBackendMigration(root);
  await runBackendMigrations(root, 'apply');
  const { model } = await inspectBackend(root);
  const api = await createBackendHttpApp(root, model!, await loadRuntimeBindings(root));
  onTestFinished(() => api.close());
  const request = (op: string, cookie = '', body?: object) =>
    api.app.request('/api/_modules/' + op, {
      method: body ? 'POST' : 'GET',
      headers: { cookie, 'content-type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
    });
  async function call<T = unknown>(op: string, status: number, cookie = '', body?: object) {
    const response = await request(op, cookie, body);
    const value = (await response.json()) as { data: T };
    expect(response.status, op + ' ' + JSON.stringify(value)).toBe(status);
    return value.data;
  }
  const signIn = async (username: string, manager = '') => {
    const credentials = { username, password: randomUUID() };
    if (manager) await call('auth/create', 200, manager, credentials);
    else {
      const setup = randomUUID();
      vi.stubEnv('SRIJIKA_INITIAL_OWNER', setup);
      await call('auth/bootstrap', 200, '', { ...credentials, setup });
    }
    const response = await request('auth/sign-in', '', credentials);
    expect(response.status).toBe(200);
    return response.headers.get('set-cookie')!.split(';')[0]!;
  };
  const owner = await signIn('manager');
  const player = await signIn('player', owner);
  const guest = await signIn('guest', owner);
  async function client<T>(name: string, cookie: string) {
    const url = pathToFileURL(join(root, 'src/shared/modules', name, 'client.ts'));
    const exports = (await import(url.href)) as Record<string, (send: typeof fetch) => T>;
    return exports[name]!(async (url, init) => {
      if (typeof url !== 'string') throw new Error('Expected a relative client URL.');
      return api.app.request(url, {
        ...init,
        headers: { ...init?.headers, cookie },
      });
    });
  }
  return { root, call, owner, player, guest, client };
}
