import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withNative } from './guide-native.mts';

interface Order {
  id: string;
  note: string | null;
}
interface Client {
  createClient(options: {
    baseUrl: string;
    headers: Record<string, string>;
    fetch: typeof fetch;
  }): {
    orders: {
      list(): Promise<{ data: Order[] }>;
      create(params: { input: { note: string } }): Promise<{ data: Order }>;
      update(params: { id: string; input: { note: string } }): Promise<{ data: Order }>;
      read(params: { id: string }): Promise<{ data: Order }>;
      delete(params: { id: string }): Promise<void>;
    };
  };
}

const auth = '/api/_modules/auth/';
const roles = '/api/_modules/roles/';
const admin = '/api/_admin/capabilities?resource=orders';
const orders = '/api/orders';

function requests(origin: string, sdk: Client) {
  const send: typeof fetch = (input, init) =>
    fetch(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(5000) });
  async function call(path: string, status: number, cookie = '', body?: object) {
    const response = await send(origin + path, {
      headers: {
        origin,
        ...(cookie && { cookie }),
        ...(body && { 'content-type': 'application/json' }),
      },
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    });
    assert.equal(response.status, status, path);
    const bytes = Buffer.from(await response.arrayBuffer());
    return { headers: response.headers, bytes };
  }
  async function login(account: { username: string; password: string }) {
    const { headers } = await call(auth + 'sign-in', 200, '', account);
    const cookies = headers.getSetCookie();
    const session = cookies[0] ?? '';
    assert(
      cookies.length === 1 && session.includes('HttpOnly') && session.includes('SameSite=Strict'),
    );
    const cookie = session.split(';')[0] ?? '';
    assert(/^sj_session=[a-f0-9]{64}$/u.test(cookie), 'Expected a local session');
    return cookie;
  }
  function access(cookie: string) {
    return sdk.createClient({ baseUrl: origin, headers: { origin, cookie }, fetch: send }).orders;
  }
  return { call, login, access };
}
type App = ReturnType<typeof requests>;

async function setup({ call, login }: App, api: string) {
  const owner = { username: 'owner', password: randomUUID() };
  const reader = { username: 'reader', password: randomUUID() };
  const first = await call(auth + 'status', 200);
  assert.deepEqual(JSON.parse(first.bytes.toString()), { data: { setup: true } });
  const proof = join(api, '.srijika', 'owner-setup.txt');
  const setup = (await readFile(proof, 'utf8')).trim();
  await call(auth + 'bootstrap', 200, '', { ...owner, setup });
  await call(auth + 'bootstrap', 409, '', { ...owner, setup });
  assert(!(await readdir(join(api, '.srijika'))).includes('owner-setup.txt'));
  const full = await login(owner);
  await call(auth + 'create', 200, full, reader);
  const limited = await login(reader);
  await call(orders, 403, limited);
  await call(roles + 'role', 200, full, { name: 'List', permissions: ['GET /api/orders'] });
  await call(roles + 'assign', 200, full, {
    username: reader.username,
    department: 'global',
    roles: ['List'],
  });
  return { full, limited };
}

interface State {
  full: string;
  limited: string;
  row: Order;
}
async function exercise(app: App, api: string, prior?: State): Promise<State> {
  const { call, access } = app;
  const { full, limited } = prior ?? (await setup(app, api));
  const sdk = access(full);
  await call(admin, 200, full);
  await call(admin, 403, limited);
  await call(orders, 403, limited, { note: 'Forbidden' });
  const { id } = prior?.row ?? (await sdk.create({ input: { note: 'Counter' } })).data;
  assert.match(id, /^[a-f0-9-]{36}$/u);
  const row = { id, note: 'Lunch' };
  if (!prior) assert.deepEqual(await sdk.update({ id, input: { note: row.note } }), { data: row });
  assert.deepEqual(await sdk.read({ id }), { data: row });
  assert.deepEqual((await access(limited).list()).data, [row]);
  await call(orders + '/' + id, 403, limited);
  if (prior) {
    await call(roles + 'assign', 200, full, {
      username: 'reader',
      department: 'global',
      roles: [],
    });
    await call(orders, 403, limited);
    await sdk.delete({ id });
    await call(orders + '/' + id, 404, full);
    assert.deepEqual((await sdk.list()).data, []);
    await call(auth + 'sign-out', 200, full, {});
    await call(orders, 403, full);
  }
  return { full, limited, row };
}

export async function verifyDeployment(root: string, client: string) {
  const api = join(root, 'apps/api');
  const panel = join(root, 'public');
  const env = { SRIJIKA_ADMIN_DIST: panel, SRIJIKA_LOCAL_HTTP: '1' };
  const sdk = (await import(pathToFileURL(client).href)) as Client;
  let previous: State | undefined;
  for (const start of ['first launch', 'restart']) {
    await withNative(join(root, 'orders'), root, ['--managed', api], env, async (origin) => {
      const app = requests(origin, sdk);
      const ready = await app.call('/readyz', 200);
      assert.deepEqual(JSON.parse(ready.bytes.toString()), { ready: true });
      for (const file of [
        'index.html',
        'admin.js',
        'admin.css',
        'admin.json',
        'team.js',
        'graph.js',
      ]) {
        const path = file === 'index.html' ? '/admin' : '/admin/' + file;
        const [asset, expected] = await Promise.all([
          app.call(path, 200),
          readFile(join(panel, file)),
        ]);
        assert(asset.bytes.equals(expected), 'Unexpected deployed admin asset');
      }
      previous = await exercise(app, api, previous);
    });
    assert(previous, 'Missing managed session after ' + start);
  }
}
