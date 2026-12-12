import { appendFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { initializeBackend } from '../src/backend/database.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import { createBackendHttpApp, loadRuntimeBindings } from '../src/backend/http.js';
import { inspectBackend } from '../src/backend/compiler.js';
import { applyModules, planModules } from '../src/backend/modules/index.js';
import { definition } from '../src/backend/modules/auth.js';
import { orderModules } from '../src/backend/modules/definition.js';
import { planInstall } from '../src/backend/modules/planner.js';
import { writePlan, type PlannedFile } from '../src/backend/modules/files.js';
import { SrijikaProjectFileSystem } from '../src/project-filesystem.js';

const roots: string[] = [];
async function temp() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sj-module-')));
  roots.push(root);
  return root;
}
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

it('plans before writing, detects stale inputs and preserves customized modules across upgrades', async () => {
  const root = await temp();
  await expect(planModules(root, 'auth')).rejects.toThrow(/init/);
  await initializeBackend(root, 'sqlite');
  await expect(planModules(root, 'auth', { app: 'missing' })).rejects.toThrow(/app/);
  const preview = await planModules(root, 'auth');
  expect(preview.migration.sql.join(' ')).toContain('accounts');
  const path = join(root, 'src/shared/modules/auth/accounts.ts');
  await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' });
  const server = join(root, 'srijika.server.ts');
  await writeFile(server, '// local bindings');
  await expect(applyModules(root, 'auth', preview.planId)).rejects.toThrow(/Stale/);
  const revised = await planModules(root, 'auth');
  expect(revised.registration).toContain('modules');
  await applyModules(root, 'auth', revised.planId);
  expect((await planModules(root, 'auth')).files.every((f) => f.status === 'unchanged')).toBe(true);
  await appendFile(path, '// my edit');
  const again = await planModules(root, 'auth');
  await applyModules(root, 'auth', again.planId);
  expect(await readFile(path, 'utf8')).toContain('my edit');
  const upgraded = {
    ...definition,
    version: 2,
    files: { ...definition.files, 'accounts.ts': definition.files['accounts.ts'] + '// update' },
  };
  expect(
    (await planInstall(root, 'auth', {}, [upgraded])).files.some((f) => f.status === 'conflict'),
  ).toBe(true);
  expect(await readFile(server, 'utf8')).toBe('// local bindings');
  expect(() => orderModules(['auth'], [{ ...definition, depends: ['auth'] }])).toThrow(/cycle/);
  expect(() => orderModules(['auth'], [{ ...definition, depends: ['missing'] }])).toThrow(
    /prerequisite/,
  );
});

it('rolls back completed writes after an exclusive-create failure', async () => {
  const root = await temp();
  const fs = await SrijikaProjectFileSystem.open(root);
  await mkdir(join(root, 'keep'));
  await writeFile(join(root, 'keep/local'), 'local');
  const write = (path: string): PlannedFile => ({
    path,
    current: null,
    edited: false,
    status: 'create',
    source: 'new',
  });
  await expect(writePlan(fs, [write('new/one'), write('keep/local')])).rejects.toThrow();
  await expect(fs.inspectDirectory('new')).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await readFile(join(root, 'keep/local'), 'utf8')).toBe('local');
});

it('creates the first owner explicitly and protects identity, resets, disabled accounts, logout and expiry', async () => {
  const root = await temp();
  await initializeBackend(root, 'sqlite');
  const plan = await planModules(root, 'auth');
  await applyModules(root, 'auth', plan.planId);
  await planBackendMigration(root);
  await runBackendMigrations(root, 'apply');
  const { model } = await inspectBackend(root);
  const api = await createBackendHttpApp(root, model!, await loadRuntimeBindings(root));
  const send = (op: string, cookie = '', body?: object) =>
    api.app.request('/api/_modules/auth/' + op, {
      method: body ? 'POST' : 'GET',
      headers: { cookie, 'content-type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
    });
  const value = () => randomBytes(32).toString('hex');
  const owner = { username: 'owner', password: value() };
  const member = { username: 'waiter', password: value() };
  const cookie = (response: Response) => response.headers.get('set-cookie')!.split(';')[0]!;
  try {
    const setup = value();
    expect((await send('bootstrap', '', { ...owner, setup })).status).toBe(403);
    vi.stubEnv('SRIJIKA_INITIAL_OWNER', setup);
    expect((await send('bootstrap', '', { ...owner, setup })).status).toBe(200);
    expect((await send('bootstrap', '', { ...owner, setup })).status).toBe(409);
    const login = await send('sign-in', '', owner);
    const manager = cookie(login);
    expect(await login.json()).toEqual({
      data: { id: expect.any(String) as unknown, username: 'owner', owner: true },
    });
    expect((await send('active', manager, { username: 'owner', active: false })).status).toBe(409);
    expect((await send('create', manager, member)).status).toBe(200);
    const staff = cookie(await send('sign-in', '', member));
    expect((await send('create', staff, member)).status).toBe(403);
    expect((await send('me', staff)).status).toBe(200);
    const changed = { ...member, password: value() };
    expect((await send('reset', manager, changed)).status).toBe(200);
    expect((await send('me', staff)).status).toBe(401);
    expect((await send('sign-in', '', member)).status).toBe(401);
    const second = cookie(await send('sign-in', '', changed));
    expect((await send('sign-out', second, {})).status).toBe(200);
    expect((await send('me', second)).status).toBe(401);
    const third = cookie(await send('sign-in', '', changed));
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 9 * 3600_000);
    expect((await send('me', third)).status).toBe(401);
    clock.mockRestore();
    expect((await send('active', manager, { username: 'waiter', active: false })).status).toBe(200);
    expect((await send('me', third)).status).toBe(401);
    expect((await send('sign-in', '', changed)).status).toBe(401);
  } finally {
    await api.close();
  }
}, 30000);
