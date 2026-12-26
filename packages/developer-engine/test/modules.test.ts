import { memory } from '../../../examples/file-provider/memory.ts';
import { openQueue, createWorker } from '../src/backend/queue.js';
import type { Contract, Storage } from '../../../examples/file-provider/memory-data.ts';
import { execFileSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { appendFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { initializeBackend, type SqlConnection } from '../src/backend/database.js';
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
    (await planInstall(root, 'auth', {}, [upgraded], true)).files.some(
      (f) => f.status === 'conflict',
    ),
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

type Result = Record<string, unknown>;
async function start(module: string, driver: 'sqlite' | 'postgres' = 'sqlite') {
  const root = await temp();
  await initializeBackend(root, driver);
  const plan = await planModules(root, module);
  await applyModules(root, module, plan.planId);
  await planBackendMigration(root);
  await runBackendMigrations(root, 'apply');
  const { model } = await inspectBackend(root);
  const server = await loadRuntimeBindings(root);
  const api = await createBackendHttpApp(root, model!, server);
  const send = (op: string, cookie: string, body?: object) =>
    api.app.request('/api/_modules/' + op, {
      method: body ? 'POST' : 'GET',
      headers: { cookie, 'content-type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
    });
  const value = () => randomBytes(32).toString('hex');
  const manager = { username: 'owner', password: value() };
  const staff = { username: 'staff', password: value() };
  const setup = value();
  vi.stubEnv('SRIJIKA_INITIAL_OWNER', setup);
  const cookie = (response: Response) => response.headers.get('set-cookie')!.split(';')[0]!;
  try {
    const bootstrap = await send('auth/bootstrap', '', { ...manager, setup });
    expect(bootstrap.status).toBe(200);
    const owner = cookie(await send('auth/sign-in', '', manager));
    expect((await send('auth/create', owner, staff)).status).toBe(200);
    const worker = cookie(await send('auth/sign-in', '', staff));
    const call = async <T = Result>(op: string, body?: object, session = owner) => {
      const r = await send(op, session, body);
      expect(r.status, op).toBe(200);
      return ((await r.json()) as { data: T }).data;
    };
    return { root, api, server, send, owner, worker, call };
  } catch (error) {
    await api.close();
    throw error;
  }
}

it('uses the same permission matrix for role changes and department reassignment', async () => {
  const { api, send, call, worker } = await start('roles');
  try {
    for (const name of ['floor', 'kitchen']) await call('roles/department', { name });
    for (const [name, code] of [
      ['lead', 'inventory.write'],
      ['clerk', 'inventory.read'],
    ])
      await call('roles/role', { name, permissions: [code] });
    const change = { username: 'staff', department: 'floor', roles: ['clerk', 'lead'] };
    expect((await send('roles/assign', worker, change)).status).toBe(403);
    await call('roles/assign', change);
    const matrix = () => call<Result[]>('roles/matrix', undefined, worker);
    expect(await matrix()).toHaveLength(2);
    expect((await send('roles/assign', worker, { ...change, roles: ['unknown'] })).status).toBe(
      403,
    );
    await call('roles/assign', { ...change, department: 'kitchen', roles: ['lead'] });
    await call('roles/assign', { ...change, roles: [] });
    expect(await matrix()).toEqual([
      { department: 'kitchen', role: 'lead', permission: 'inventory.write' },
    ]);
    await call('auth/active', { username: 'staff', active: false });
    expect((await send('roles/matrix', worker)).status).toBe(401);
  } finally {
    await api.close();
  }
}, 30000);

it('records committed changes, excludes failed writes and payloads, scopes exports and limits retention', async () => {
  const { api, owner, worker, send, call, root, server } = await start('audit');
  try {
    const logins = await call<{ actor: string; subject: string }[]>(
      'audit/list?event=auth.sign-in',
    );
    expect(logins).toHaveLength(2);
    for (const entry of logins) expect(entry.actor).toBe(entry.subject);
    expect((await send('audit/purge', worker, { days: 1 })).status).toBe(403);
    const op = 'roles/department';
    const data = { name: 'front-desk' };
    await call(op, data);
    expect((await send(op, owner, data)).status).toBe(409);
    expect((await send('audit/list', worker)).status).toBe(403);
    expect((await send('audit/export', worker)).status).toBe(403);
    expect(await call<Result[]>('audit/list?event=roles.department')).toHaveLength(1);
    const events = await (await send('audit/export', owner)).text();
    expect(events).not.toMatch(/password|setupValue|verifier|front-desk|cookie/);
    const { record } = (await import(
      pathToFileURL(join(root, 'src/shared/modules/audit/events.ts')).href
    )) as {
      record: (
        db: SqlConnection,
        actor: string,
        event: string,
        subject: string,
        key: string,
      ) => Promise<void>;
    };
    const previous = server.modules!;
    server.modules = async (_request, db) => {
      const insert = () => record(db as SqlConnection, 'manager', 'manual', 'receipt', 'job-1');
      await insert();
      await insert();
      await db.query('UPDATE srijika_data_activity SET created=$1 WHERE correlation=$2', [
        '2000-01-01T00:00:00Z',
        'job-1',
      ]);
      return Response.json(null, { status: _request.url.endsWith('rollback') ? 409 : 200 });
    };
    expect((await send('audit/rollback', owner, {})).status).toBe(409);
    const handler = server.modules;
    server.modules = previous;
    expect(await call<Result[]>('audit/list?event=manual')).toHaveLength(0);
    server.modules = handler;
    expect((await send('audit/commit', owner, {})).status).toBe(200);
    server.modules = previous;
    expect(await call<Result[]>('audit/list?event=manual')).toHaveLength(1);

    expect((await send('audit/purge', owner, { days: 0 })).status).toBe(400);
    await call('audit/purge', { days: 1 });
    expect(await call<Result[]>('audit/list?event=audit.purge')).toHaveLength(1);
    expect(await call<Result[]>('audit/list?event=manual')).toHaveLength(0);
  } finally {
    await api.close();
  }
}, 30000);

it('keeps branding public, preferences private and changes owner-only', async () => {
  const { api, send, owner, worker, call, root, server } = await start('settings');
  try {
    const data = { name: 'name', value: 'Juniper' };
    expect((await send('settings/save', worker, data)).status).toBe(403);
    for (const [name, value] of [
      ['theme', 'custom'],
      ['font', 'unknown'],
      ['logo', 'data:text/html'],
      ['palette', '#fff'],
    ])
      expect((await send('settings/save', owner, { name, value })).status).toBe(400);
    const initial = await call('settings/public', undefined, '');
    expect(initial).toMatchObject({ palette: '#154f43', theme: 'light', font: 'system-ui' });
    await call('settings/save', data);
    await call('settings/save', { name: 'theme', value: 'dark' });
    await call('settings/reset', { name: 'theme' });
    const result = await call('settings/public', undefined, '');
    expect(result).toMatchObject({ name: 'Juniper', theme: 'light' });
    expect(result).not.toHaveProperty('navigation');
  } finally {
    await api.close();
  }
  const reopened = await createBackendHttpApp(root, (await inspectBackend(root)).model!, server);
  try {
    expect(
      await (await reopened.app.request('/api/_modules/settings/public')).json(),
    ).toMatchObject({ data: { name: 'Juniper' } });
  } finally {
    await reopened.close();
  }
}, 30000);

it('replaces and deletes unshared files, protects private content and cleans interrupted uploads', async () => {
  const { api, root, call, owner, worker, send } = await start('file-upload');
  const store = await temp();
  vi.stubEnv('SRIJIKA_FILE_ROOT', store);
  try {
    const upload = { mime: 'text/plain', base64: Buffer.from('menu').toString('base64') };
    const command = 'file-upload/upload';
    expect((await send(command, worker, upload)).status).toBe(403);
    expect((await send(command, owner, { ...upload, mime: 'image/png' })).status).toBe(415);
    expect(
      (await send(command, owner, { ...upload, base64: Buffer.alloc(524289).toString('base64') }))
        .status,
    ).toBe(413);
    const item = await call<{ id: string }>(command, upload);
    const { id } = item;
    const query = 'file-upload/content?id=' + id;
    expect((await send(query, worker)).status).toBe(403);
    expect(await (await send(query, owner)).text()).toBe('menu');
    await call('file-upload/attach', { id, reference: 'dish' });
    await call('file-upload/attach', { id, reference: 'drink' });
    await call('file-upload/detach', { id, reference: 'drink' });
    expect((await send('file-upload/delete', owner, { id })).status).toBe(409);
    expect((await send('file-upload/replace', owner, { ...upload, id })).status).toBe(409);
    await call('file-upload/detach', { id, reference: 'dish' });
    await call('file-upload/replace', {
      ...upload,
      id,
      base64: Buffer.from('new').toString('base64'),
    });
    expect(await (await send(query, owner)).text()).toBe('new');
    expect(await readdir(store)).toHaveLength(1);
    await call('file-upload/delete', { id });
    expect(await readdir(store)).toHaveLength(0);
    expect((await send(command, owner, { ...upload, published: true })).status).toBe(400);
    const base64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2foAAAAASUVORK5CYII=';
    const logo = await call<{ id: string }>(command, {
      mime: 'image/png',
      base64,
      published: true,
    });
    const png = await send('file-upload/content?id=' + logo.id, '');
    expect(png.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await png.arrayBuffer()).toString('base64')).toBe(base64);
    await call('file-upload/delete', { id: logo.id });
    const { useStore: registerStore } = (await import(
      pathToFileURL(join(root, 'src/shared/modules/file-upload/store.ts')).href
    )) as { useStore: (s: object) => void };
    const pending = new Set<string>();
    registerStore({
      write: (key: string) => {
        pending.add(key);
        return Promise.reject(new Error('interrupted'));
      },
      delete: (key: string) => Promise.resolve(pending.delete(key)),
    });
    expect((await send(command, owner, upload)).status).toBe(500);
    expect(pending.size).toBe(0);
    for (const cause of [{ code: 'EEXIST' }, { status: 409 }]) {
      const remove = vi.fn(() => Promise.resolve());
      registerStore({
        write: () => Promise.reject(Object.assign(new Error('collision'), cause)),
        delete: remove,
      });
      expect((await send(command, owner, upload)).status).toBe(409);
      expect(remove).not.toHaveBeenCalled();
    }
  } finally {
    await api.close();
  }
}, 30000);

it('delivers only committed notifications, deduplicates, applies preferences and bounds delivery retries', async () => {
  const { api, send, call, root, server, owner, worker } = await start('notifications');
  try {
    const op = 'notifications/send',
      inbox = 'notifications/inbox';
    const data = { username: 'staff', event: 'ticket-1', order: '27', status: 'ready' };
    const original = server.modules!;
    server.modules = async (...args) => {
      await original(...args);
      return Response.json(null, { status: 409 });
    };
    expect((await send(op, owner, data)).status).toBe(409);
    server.modules = original;
    expect(await call(inbox, undefined, worker)).toEqual([]);
    const item = await call(op, data);
    expect(await call(op, data)).toEqual(item);
    expect(await call(inbox, undefined, worker)).toEqual([
      {
        ...item,
        created: expect.any(String) as unknown,
        message: 'Order 27 is ready',
        seen: false,
      },
    ]);
    expect((await send('notifications/read', owner, item)).status).toBe(404);
    await call('notifications/read', item, worker);
    expect((await send('notifications/deliver', owner, {})).status).toBe(503);
    const { useDelivery } = (await import(
      pathToFileURL(join(root, 'src/shared/modules/notifications/worker.ts')).href
    )) as { useDelivery: (f: () => Promise<void>) => void };
    const fail = vi.fn().mockRejectedValue(new Error('provider unavailable'));
    useDelivery(fail);
    for (let i = 1; i <= 3; i++)
      expect(await call('notifications/deliver', {})).toMatchObject({
        attempts: i,
        state: i === 3 ? 'failed' : 'queued',
      });
    expect(await call('notifications/deliver', {})).toEqual({ state: 'idle' });
    const success = vi.fn().mockResolvedValue(undefined);
    useDelivery(success);
    await call('notifications/retry', item);
    expect(await call('notifications/deliver', {})).toMatchObject({ state: 'sent' });
    expect(success).toHaveBeenCalledTimes(1);
    expect(await call('notifications/preferences', undefined, worker)).toEqual({ enabled: true });
    await call('notifications/preferences', { enabled: false }, worker);
    expect(await call('notifications/preferences', undefined, worker)).toEqual({ enabled: false });
    expect(await call('notifications/preferences')).toEqual({ enabled: true });
    expect(await call(op, { ...data, event: 'ticket-2' })).toEqual({ id: null });
    expect(await call(inbox, undefined, worker)).toMatchObject([{ seen: true }]);
  } finally {
    await api.close();
  }
}, 30000);

function sqlEngines(title: string, run: (driver: 'sqlite' | 'postgres') => Promise<void>) {
  it(title + ' on SQLite', () => run('sqlite'), 30000);
  const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
  it.skipIf(!bin)(
    title + ' on PostgreSQL',
    async () => {
      const root = await temp();
      const data = join(root, 'data');
      execFileSync(join(bin!, 'initdb'), [
        '-D',
        data,
        '-U',
        'postgres',
        '-A',
        'trust',
        '--no-locale',
      ]);
      const ctl = (...args: string[]) =>
        execFileSync(join(bin!, 'pg_ctl'), ['-D', data, '-w', ...args]);
      ctl('-l', join(root, 'server.log'), '-o', '-k ' + root + " -c listen_addresses=''", 'start');
      try {
        const url = 'postgresql://postgres@/postgres?host=' + encodeURIComponent(root);
        vi.stubEnv('DATABASE_URL', url);
        vi.stubEnv('MIGRATION_DATABASE_URL', url);
        await run('postgres');
      } finally {
        ctl('stop');
      }
    },
    60000,
  );
}

sqlEngines(
  'relays committed order notifications and catches up after a disconnected queue',
  async (driver) => {
    const { root, api, owner, worker, call, send, server } = await start('notifications', driver);
    type Notice = { id: string; created: string };
    type Publish = (notice: Notice) => Promise<void>;
    const queue = await openQueue<Notice>({ concurrency: 1, leaseMs: 30000 });
    try {
      const file = (name: string) =>
        pathToFileURL(join(root, 'src/shared/modules/notifications', name + '.ts')).href;
      const { useOutbox: register } = (await import(file('outbox'))) as {
        useOutbox: (f: Publish) => void;
      };
      const { useDelivery: deliver } = (await import(file('worker'))) as {
        useDelivery: (f: (recipient: string, message: string, id: string) => Promise<void>) => void;
      };
      const publish = vi.fn((notice: Notice) =>
        queue.enqueue({
          id: notice.id,
          payload: notice,
          deadlineMs: Date.parse(notice.created) + 60000,
          maxAttempts: 3,
        }),
      );
      expect((await send('notifications/replay', owner, {})).status).toBe(503);
      register(publish);
      const provider = vi.fn(() => Promise.resolve());
      deliver(provider);
      const operation = 'notifications/send';
      const data = { username: 'staff', order: '47', event: 'order-47', status: 'ready' };
      const original = server.modules!;
      server.modules = async (...args) => {
        expect((await original(...args)).status).toBe(200);
        return Response.json(null, { status: 409 });
      };
      expect((await send(operation, owner, data)).status).toBe(409);
      server.modules = original;
      expect(publish).not.toHaveBeenCalled();
      expect(await queue.claim()).toBeNull();

      const log = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      publish.mockRejectedValueOnce(new Error('transport details'));
      const first = await call<{ id: string }>(operation, data);
      expect(log).toHaveBeenCalledWith('Notification pending. Replay the outbox.');
      expect(await queue.status(first.id)).toBeNull();
      const second = await call<{ id: string }>(operation, {
        ...data,
        event: 'order-48',
        order: '48',
      });
      expect(await call(operation, { ...data, event: 'order-48', order: '48' })).toEqual(second);
      const dispatch = 'notifications/deliver';
      expect((await send(dispatch, worker, second)).status).toBe(403);
      expect((await send(dispatch, owner, { id: 'unknown' })).status).toBe(400);
      expect(provider).not.toHaveBeenCalled();

      const consumer = createWorker(
        queue,
        async (job) => {
          const result = await call<{ state: string }>(dispatch, { id: job.payload.id });
          if (result.state === 'queued') throw new Error('Retry delivery.');
        },
        { retryMs: 0 },
      );
      expect(await consumer.runOne()).toBe(true);
      expect(provider).toHaveBeenCalledWith(expect.any(String), 'Order 48 is ready', second.id);
      expect(await call(dispatch, second)).toEqual({ state: 'idle' });
      expect(await consumer.runOne()).toBe(false);

      expect((await send('notifications/replay', worker, {})).status).toBe(403);
      expect((await send('notifications/replay', owner, { after: 'invalid' })).status).toBe(400);
      const page = { next: null, count: 1 };
      expect(await call('notifications/replay', {})).toEqual(page);
      expect(await call('notifications/replay', {})).toEqual(page);
      expect(await queue.status(first.id)).toBe('pending');
      await call('notifications/preferences', { enabled: false }, worker);
      expect(await consumer.runOne()).toBe(true);
      expect(await queue.status(first.id)).toBe('done');
      expect(provider).toHaveBeenCalledTimes(1);
      expect(await call('notifications/replay', {})).toEqual({ next: null, count: 0 });
      await consumer.stop();
    } finally {
      await queue.close();
      await api.close();
    }
  },
);

sqlEngines('retains private links and public IDs across file providers', async (driver) => {
  const { api, root, owner, worker, send, call, server } = await start('file-upload', driver);
  const dir = await temp();
  vi.stubEnv('SRIJIKA_FILE_ROOT', dir);
  const upload = 'file-upload/upload';
  const payload = { mime: 'text/plain', base64: Buffer.from('private menu').toString('base64') };
  try {
    const { id } = await call<{ id: string }>(upload, payload);
    const route = 'file-upload/content?id=' + id;
    const read = async () => (await send(route, owner)).text();
    expect(await read()).toBe('private menu');
    await call('file-upload/attach', { id, reference: 'menu' });
    const [key] = await readdir(dir);
    expect(key).toBeTruthy();
    expect(key).not.toBe(id);

    const file = (name: string) =>
      pathToFileURL(join(root, 'src/shared/modules/file-upload', name + '.ts')).href;
    const { useProvider } = (await import(file('store'))) as {
      useProvider: (store: Storage) => void;
    };
    const { local } = (await import(file('local'))) as { local: (root: string) => Storage };
    const contract = (await import(file('provider'))) as Contract;
    const replacement = memory(contract);
    const options = { limit: 524288 };
    await replacement.write(key!, local(dir).read(key!, options), options);
    const stat = vi.spyOn(replacement, 'stat');
    const fetch = vi.spyOn(replacement, 'read');
    useProvider(replacement);
    expect((await send(route, worker)).status).toBe(403);
    expect((await send(route, '')).status).toBe(401);
    expect(stat).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(await read()).toBe('private menu');
    expect((await send('file-upload/delete', owner, { id })).status).toBe(409);

    const write = vi.spyOn(replacement, 'write');
    const original = server.modules!;
    server.modules = async (...args) => {
      expect((await original(...args)).status).toBe(200);
      return Response.json(null, { status: 409 });
    };
    expect((await send(upload, owner, payload)).status).toBe(409);
    server.modules = original;
    const other = write.mock.calls[0]![0];
    await expect(replacement.stat(other, options)).rejects.toMatchObject({ status: 404 });
    expect(await read()).toBe('private menu');

    stat.mockRejectedValueOnce(new Error('provider secret'));
    const failure = await send(route, owner);
    expect(failure.status).toBe(503);
    expect(await failure.json()).toEqual({ error: 'File operation failed.' });
    await call('file-upload/detach', { id, reference: 'menu' });
    const cancel = new AbortController();
    server.modules = async (...args) => {
      const result = await original(...args);
      cancel.abort();
      return result;
    };
    const stopped = await api.app.request('/api/_modules/file-upload/replace', {
      method: 'POST',
      signal: cancel.signal,
      headers: { cookie: owner, 'content-type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        id,
        base64: Buffer.from('aborted change').toString('base64'),
      }),
    });
    server.modules = original;
    expect(stopped.status).toBe(499);
    expect(write).toHaveBeenCalledTimes(2);
    await expect(replacement.stat(write.mock.calls[1]![0], options)).rejects.toMatchObject({
      status: 404,
    });
    expect(await read()).toBe('private menu');
    await call('file-upload/delete', { id });
    await expect(replacement.stat(key!, options)).rejects.toMatchObject({ status: 404 });
    expect(await readdir(dir)).toEqual([key]);
  } finally {
    await api.close();
  }
});

sqlEngines(
  'groups sales by local day, keeps exact totals and enforces departmental scope',
  async (driver) => {
    const { root, api, send, owner, worker, call } = await start('reporting', driver);
    try {
      const entry = { department: 'floor', currency: 'INR', category: 'Food', amount: 2000000000 };
      const insert = (ticket: string, occurred: string, extra: object = {}) =>
        call('reporting/entry', { ...entry, ticket, occurred, ...extra });
      const instant = '2026-02-01T18:30:00.000Z';
      await insert('a', instant);
      await insert('b', instant);
      await insert('returns', instant, { amount: -123 });
      await insert('outside', '2026-02-01T18:29:59.999Z');
      await insert('foreign', instant, { currency: 'EUR' });
      await insert('restricted', instant, { department: 'back' });
      const params =
        '?department=floor&currency=INR&zone=Asia%2FKolkata&start=2026-02-02&end=2026-02-03';
      const summary = 'reporting/summary' + params;
      expect((await send(summary, worker)).status).toBe(403);
      await call('roles/department', { name: 'floor' });
      await call('roles/role', { name: 'reader', permissions: ['reports.read'] });
      await call('roles/assign', { username: 'staff', roles: ['reader'], department: 'floor' });
      expect((await send(summary.replace('floor', 'back'), worker)).status).toBe(403);
      const report = await call(summary, undefined, worker);
      expect(report).toEqual({
        total: 2,
        rows: [
          { label: '2026-02-02', currency: 'INR', amount: '3999999877', count: 3 },
          { label: '2026-02-03', currency: 'INR', amount: '0', count: 0 },
        ],
      });
      expect((await send(summary + '&unknown=1', owner)).status).toBe(400);
      expect(await call(summary + '&limit=1&offset=1')).toMatchObject({ rows: [{ count: 0 }] });
      expect(await call(summary + '&group=category')).toMatchObject({
        rows: [{ label: 'Food', amount: '3999999877' }],
      });
      expect(await call('reporting/entries' + params)).toMatchObject({ total: 3 });
      const csv = await (await send('reporting/export' + params, worker)).text();
      expect(csv).toBe(
        'label,currency,amount,count\r\n2026-02-02,INR,3999999877,3\r\n2026-02-03,INR,0,0\r\n',
      );
      const { decodeTotals } = (await import(
        pathToFileURL(join(root, 'src/shared/modules/reporting/decode.ts')).href
      )) as { decodeTotals: (data: unknown) => unknown };
      expect(decodeTotals({ data: report })).toEqual(report);
      expect(() => decodeTotals({ data: { ...report, rows: [{ amount: 100 }] } })).toThrow(/row/);
    } finally {
      await api.close();
    }
  },
);

sqlEngines(
  'replays exact stock after concurrency, duplicate receipts, counts and reversals',
  async (driver) => {
    const { api, send, owner, worker, call, root } = await start('inventory', driver);
    try {
      await call('inventory/unit', { name: 'kg', places: 3 });
      const sku = 'wheat',
        location = 'kitchen';
      const base = { sku, location };
      for (const name of [location, 'store']) await call('inventory/location', { name });
      await call('inventory/item', { sku, unit: 'kg', minimum: '1.250' });
      const read = (where = location) =>
        call<{ quantity: string; low: boolean }>('inventory/balance?sku=wheat&location=' + where);
      const receipt = { ...base, ticket: 'invoice-1', quantity: '3.250' };
      const path = 'inventory/receipt';
      expect((await send(path, worker, receipt)).status).toBe(403);
      expect((await send(path, owner, { ...receipt, quantity: '3.2500' })).status).toBe(400);
      const [one, two] = await Promise.all([call(path, receipt), call(path, receipt)]);
      expect(one).toEqual(two);
      expect((await read()).quantity).toBe('3.250');
      const transfer = { ...base, other: 'store', ticket: 'move', quantity: '1.000' };
      for (const [op, data] of [
        ['department', { name: location }],
        ['role', { name: 'clerk', permissions: ['inventory.read', 'inventory.write'] }],
        ['assign', { username: 'staff', department: location, roles: ['clerk'] }],
      ] as const)
        await call('roles/' + op, data);
      expect((await send('inventory/transfer', worker, transfer)).status).toBe(403);
      expect((await read()).quantity).toBe('3.250');
      await call('inventory/transfer', transfer);
      expect((await read('store')).quantity).toBe('1.000');
      const { onLowStock } = (await import(
        pathToFileURL(join(root, 'src/shared/modules/inventory/balance.ts')).href
      )) as { onLowStock: (handler: () => Promise<void>) => void };
      const notify = vi.fn().mockResolvedValue(undefined);
      const consume = (ticket: string) =>
        send('inventory/consume', worker, { ...base, ticket, quantity: '2.000' });
      onLowStock(() => Promise.reject(new Error('queue unavailable')));
      expect((await consume('meal-a')).status).toBe(500);
      expect((await read()).quantity).toBe('2.250');
      onLowStock(notify);
      const results = await Promise.all([consume('meal-a'), consume('meal-b')]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await read()).toMatchObject({ low: true, quantity: '0.250' });
      expect(notify).toHaveBeenCalledTimes(1);
      await call('inventory/reverse', { ticket: 'undo', original: 'move' });
      expect((await read('store')).quantity).toBe('0.000');
      expect(
        (await send('inventory/reverse', owner, { ticket: 'undo-again', original: 'move' })).status,
      ).toBe(409);
      await call('inventory/count', { ...base, ticket: 'count-1', quantity: '2.003' });
      expect((await read()).quantity).toBe('2.003');
      const history = await call<{ delta: string }[]>(
        'inventory/ledger?sku=wheat&location=kitchen',
      );
      expect(history.reduce((n, m) => n + Math.round(Number(m.delta) * 1000), 0)).toBe(2003);
    } finally {
      await api.close();
    }
  },
);
