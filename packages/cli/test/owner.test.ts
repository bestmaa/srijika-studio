import {
  applyBackendSetup,
  applyModules,
  createBackendHttpApp,
  initializeBackend,
  inspectBackend,
  inspectBackendSetup,
  openBackendDatabase,
  planModules,
  type RuntimeBindings,
} from '@srijika/developer-engine';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { expect, it, vi } from 'vitest';
import { parseSrijikaArguments } from '../src/arguments.js';
import { runSrijikaCli } from '../src/cli.js';
import { runOwner } from '../src/owner.js';

it('rejects password arguments, invalid commands and multiline or short input', async () => {
  const args = ['owner', 'create', '--username', 'owner'];
  const secret = randomBytes(16).toString('hex');
  await expect(runSrijikaCli(['backend', ...args, '--password', secret])).rejects.toThrow(
    /standard input/,
  );
  await expect(runSrijikaCli(['backend', 'owner', 'reset'])).rejects.toThrow(/create/);
  for (const input of ['short', secret + '\nsecond', 'x'.repeat(257)])
    await expect(runOwner(parseSrijikaArguments(args), Readable.from([input]))).rejects.toThrow(
      /12 to 256/,
    );
});

it('creates once, recovers only active owners, revokes sessions and audits changes atomically', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sj-owner-')));
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const original = randomBytes(16).toString('hex');
  const replacement = randomBytes(16).toString('hex');
  const owner = (operation: string, password: string, username = 'Owner') =>
    runOwner(
      parseSrijikaArguments(['owner', operation, root, '--username', username]),
      Readable.from([password + '\r\n']),
    );
  try {
    await initializeBackend(root, 'sqlite');
    const plan = await planModules(root, 'audit');
    await applyModules(root, 'audit', plan.planId);
    await applyBackendSetup(root, (await inspectBackendSetup(root)).planId);
    const proof = join(root, '.srijika/owner-setup.txt');
    await writeFile(proof, randomBytes(24).toString('hex') + '\n', { mode: 0o600 });
    await expect(owner('create', original)).resolves.toBe(0);
    await expect(readFile(proof)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(owner('create', replacement, 'second')).rejects.toThrow(/already exists/);

    const { model } = await inspectBackend(root);
    const bindings = (
      (await import(pathToFileURL(join(root, 'srijika.server.ts')).href)) as {
        default: RuntimeBindings;
      }
    ).default;
    const start = () => createBackendHttpApp(root, model!, bindings);
    let server = await start();
    const send = (action: string, cookie = '', body?: object) =>
      server.app.request('/api/_modules/' + action, {
        method: body ? 'POST' : 'GET',
        headers: { cookie, 'content-type': 'application/json' },
        ...(body && { body: JSON.stringify(body) }),
      });
    const login = (password: string) => send('auth/sign-in', '', { username: 'owner', password });
    const cookie = (response: Response) => response.headers.get('set-cookie')!.split(';')[0]!;
    let oldSession: string;
    try {
      oldSession = cookie(await login(original));
      expect(
        (await send('auth/create', oldSession, { username: 'staff', password: original })).status,
      ).toBe(200);
      expect(await (await send('roles/list', oldSession)).json()).toMatchObject({
        data: { departments: [{ name: 'global' }] },
      });
    } finally {
      await server.close();
    }
    await expect(owner('recover', replacement, 'staff')).rejects.toThrow(/Active owner/);
    const trigger = async (sql: string) => {
      const db = await openBackendDatabase(root, 'runtime');
      try {
        await db.script(sql);
      } finally {
        await db.close();
      }
    };
    await trigger(
      "CREATE TRIGGER reject_log BEFORE INSERT ON srijika_data_activity BEGIN SELECT RAISE(ABORT,'unavailable'); END;",
    );
    await expect(owner('recover', replacement)).rejects.toThrow(/update failed/);
    await trigger('DROP TRIGGER reject_log;');
    server = await start();
    try {
      expect((await send('auth/me', oldSession)).status).toBe(200);
      expect((await login(original)).status).toBe(200);
    } finally {
      await server.close();
    }
    await expect(owner('recover', replacement)).resolves.toBe(0);
    server = await start();
    try {
      expect((await send('auth/me', oldSession)).status).toBe(401);
      expect((await login(original)).status).toBe(401);
      const current = cookie(await login(replacement));
      const events = await (await send('audit/list', current)).text();
      expect(events).toContain('owner.create');
      expect(events).toContain('owner.recover');
      for (const password of [original, replacement])
        expect(events + JSON.stringify(log.mock.calls)).not.toContain(password);
    } finally {
      await server.close();
    }
  } finally {
    log.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
