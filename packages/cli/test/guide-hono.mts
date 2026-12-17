import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

interface Client {
  createClient(options: { baseUrl: string; headers: { cookie: string } }): {
    orders: { list(): Promise<{ data: { note: string }[] }> };
  };
}

async function exercise(
  origin: string,
  api: string,
  client: string,
  enabled: boolean,
  member: string,
) {
  const auth = '/api/_modules/auth/';
  const roles = '/api/_modules/roles/';
  async function call(path: string, expected: number, cookie = '', body?: object) {
    const result = await fetch(origin + path, {
      ...(body && { body: JSON.stringify(body), method: 'POST' }),
      headers: {
        origin,
        ...(cookie && { cookie }),
        ...(body && { 'content-type': 'application/json' }),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(result.status, expected, path);
    await result.arrayBuffer();
    return result.headers.get('set-cookie')?.split(';')[0] ?? '';
  }
  await call('/admin', enabled ? 200 : 404);
  if (enabled) {
    await call('/admin/admin.js', 200);
    await call(auth + 'status', 200);
    const owner = { username: 'owner', password: randomUUID() };
    const staff = { username: 'reader', password: randomUUID() };
    const setup = (await readFile(join(api, '.srijika/owner-setup.txt'), 'utf8')).trim();
    await call(auth + 'bootstrap', 200, '', { ...owner, setup });
    const cookie = await call(auth + 'sign-in', 200, '', owner);
    assert(/^sj_session=[0-9a-f]{64}$/u.test(cookie));
    await call('/api/orders', 201, cookie, { note: 'Counter' });
    await call(auth + 'create', 200, cookie, staff);
    await call(roles + 'role', 200, cookie, { name: 'List', permissions: ['GET /api/orders'] });
    await call(roles + 'assign', 200, cookie, {
      department: 'global',
      username: staff.username,
      roles: ['List'],
    });
    member = await call(auth + 'sign-in', 200, '', staff);
  }
  await call('/api/orders', 403, member, { note: 'Denied' });
  const sdk = (await import(pathToFileURL(client).href)) as Client;
  const data = await sdk
    .createClient({ baseUrl: origin, headers: { cookie: member } })
    .orders.list();
  assert.deepEqual(
    data.data.map((row) => row.note),
    ['Counter'],
  );
  return member;
}

async function portNumber() {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const address = listener.address();
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  assert(address && typeof address !== 'string');
  return address.port;
}
export async function checkHono(
  cli: string,
  cwd: string,
  api: string,
  dist: string,
  client: string,
) {
  let member = '';
  for (const enabled of [true, false]) {
    const port = await portNumber();
    const origin = 'http://127.0.0.1:' + port;
    const child = spawn(process.execPath, [cli, 'backend', 'serve', api, '--port', String(port)], {
      cwd,
      stdio: 'ignore',
      env: {
        PATH: process.env['PATH'],
        SRIJIKA_ADMIN_ENABLED: String(enabled),
        SRIJIKA_LOCAL_HTTP: '1',
        SRIJIKA_ADMIN_DIST: dist,
      },
    });
    const exited = once(child, 'exit');
    try {
      const deadline = Date.now() + 20000;
      for (;;) {
        assert(child.exitCode === null && Date.now() < deadline, 'Failed to start Hono');
        const res = await fetch(origin + '/api/orders', {
          redirect: 'error',
          signal: AbortSignal.timeout(1000),
        }).catch(() => null);
        if (res) {
          await res.arrayBuffer();
          assert.equal(res.status, 403);
          break;
        }
        await delay(100);
      }
      member = await exercise(origin, api, client, enabled, member);
    } finally {
      child.kill('SIGTERM');
      const stop = setTimeout(() => child.kill('SIGKILL'), 5000);
      await exited;
      clearTimeout(stop);
    }
  }
}
