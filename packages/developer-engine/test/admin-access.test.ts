import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { createServiceWorkspace } from '../src/backend/workspace.js';
import { inspectBackend } from '../src/backend/compiler.js';
import { createBackendHttpApp, loadRuntimeBindings } from '../src/backend/http.js';
import { applyBackendSetup, inspectBackendSetup } from '../src/backend/setup.js';

it.each(['sqlite', 'pglite'] as const)(
  'enforces managed admin and direct access on %s',
  async (driver) => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'managed-')));
    const workspace = join(dir, 'shop'),
      root = join(workspace, 'apps/api');
    const setupFile = join(root, '.srijika/owner-setup.txt');
    vi.stubEnv('SRIJIKA_ADMIN_ENABLED', undefined);
    try {
      await createServiceWorkspace(workspace, driver, ['admin']);
      await applyBackendSetup(root, (await inspectBackendSetup(root)).planId);
      const bindings = await loadRuntimeBindings(root);
      const service = await createBackendHttpApp(
        root,
        (await inspectBackend(root)).model!,
        bindings,
      );
      try {
        const request = (path: string, cookie = '', body?: object) =>
          service.app.request('/api/' + path, {
            headers: { cookie, 'content-type': 'application/json' },
            ...(body && { method: 'POST', body: JSON.stringify(body) }),
          });
        const auth = (action: string, body?: object, cookie = '') =>
          request('_modules/auth/' + action, cookie, body);
        const login = async (username: string, password: string) => {
          const res = await auth('sign-in', { username, password });
          expect(res.status).toBe(200);
          return res.headers.get('set-cookie')!.split(';')[0]!;
        };
        const password = randomUUID(),
          username = 'owner';
        expect(await (await auth('status')).json()).toEqual({ data: { setup: true } });
        const setup = (await readFile(setupFile, 'utf8')).trim();
        expect((await auth('bootstrap', { setup: randomUUID(), username, password })).status).toBe(
          403,
        );
        const attempts = await Promise.all(
          [1, 2].map(() => Promise.resolve(auth('bootstrap', { setup, username, password }))),
        );
        expect(attempts.map((x) => x.status).sort()).toEqual([200, 409]);
        const {
          data: { recovery },
        } = (await attempts.find((x) => x.ok)!.json()) as { data: { recovery: string } };
        await expect(readFile(setupFile)).rejects.toMatchObject({ code: 'ENOENT' });
        expect(await (await auth('status')).json()).toEqual({ data: { setup: false } });
        const owner = await login(username, password);
        const staff = { username: 'staff', password: randomUUID() };
        expect((await auth('create', staff, owner)).status).toBe(200);
        expect((await auth('active', { username, active: false }, owner)).status).toBe(409);
        const member = await login(staff.username, staff.password);
        const cap = '_admin/capabilities';
        const role = (permissions: string[], as = owner) =>
          request('_modules/roles/role', as, { name: 'Service', permissions });
        const assign = (department: string) =>
          request('_modules/roles/assign', owner, {
            username: 'staff',
            department,
            roles: ['Service'],
          });
        expect((await role(['admin.access'], member)).status).toBe(403);
        expect((await role(['GET /api/missing'])).status).toBe(400);
        expect((await role(['GET /api/orders'])).status).toBe(200);
        expect((await request('_modules/roles/department', owner, { name: 'Kitchen' })).ok).toBe(
          true,
        );
        expect((await assign('Kitchen')).ok).toBe(true);
        expect((await request('orders', member)).status).toBe(403);
        expect((await assign('global')).ok).toBe(true);
        expect((await request('orders', member)).status).toBe(200);
        expect((await request(cap, member)).status).toBe(403);
        expect((await role(['GET /api/orders', 'admin.access'])).ok).toBe(true);
        expect(await (await request(cap, member)).json()).toMatchObject({
          canManage: false,
          canExplore: false,
          resources: { orders: { operations: { list: {} } } },
        });
        expect((await request('orders', member, { note: 'x' })).status).toBe(403);
        expect((await request('_modules/audit/list', member)).status).toBe(403);
        const access = bindings.routeAccess!;
        bindings.routeAccess = () => Promise.resolve(false);
        expect((await request('orders', member)).status).toBe(403);
        const denied = (await (await request(cap, member)).json()) as { resources: object };
        expect(denied.resources).toEqual({});
        bindings.routeAccess = access;
        const policy = bindings.policies['reader']!;
        bindings.policies['reader'] = () => false;
        expect((await request('orders', member)).status).toBe(403);
        bindings.policies['reader'] = policy;
        expect((await role([])).ok).toBe(true);
        expect((await request('orders', member)).status).toBe(403);
        expect((await request(cap, member)).status).toBe(403);
        expect((await auth('sign-in', { username, password: randomUUID() })).status).toBe(401);
        const history = await (await request('_modules/audit/list', owner)).text();
        expect(history).toContain('auth.denied');
        for (const secret of [password, setup, recovery, owner, staff.password])
          expect(history).not.toContain(secret);
        const reset = { username, password: randomUUID(), recovery };
        expect((await auth('recover', reset)).status).toBe(200);
        expect((await auth('recover', reset)).status).toBe(403);
        expect((await request(cap, owner)).status).toBe(403);
        expect((await request(cap, await login(username, reset.password))).ok).toBe(true);
      } finally {
        await service.close();
      }
    } finally {
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
    }
  },
  60000,
);
