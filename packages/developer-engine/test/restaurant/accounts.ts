import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'vitest';
import { check } from '../rust-identity.js';

const auth = '/api/_modules/auth/';
const roles = '/api/_modules/roles/';
const read = ['GET /api/meals', 'GET /api/tabs'];
const grants = {
  waiter: [...read, 'POST /api/tabs'],
  kitchen: [...read, 'POST /api/preparations'],
  cashier: [...read, 'GET /api/receipts', 'POST /api/receipts'],
};
const staff = Object.keys(grants) as (keyof typeof grants)[];
const members = ['owner', ...staff] as const;
type Role = (typeof members)[number];

export async function send(
  origin: string,
  path: string,
  cookie = '',
  input?: object,
  status?: number,
) {
  const res = await fetch(origin + path, {
    headers: {
      ...(cookie && { cookie }),
      ...(input && { origin, 'content-type': 'application/json' }),
    },
    ...(input && { method: 'POST', body: JSON.stringify(input) }),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (status !== undefined) expect(res.status, path).toBe(status);
  expect(res.headers.get('content-type'), path).toMatch(/^application\/json\b/u);
  const body: unknown = await res.json();
  return { status: res.status, body, cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '' };
}

export async function setup(
  api: string,
  origin: string,
  claim?: (code: string, owner: { username: string; password: string }) => Promise<void>,
) {
  const users = Object.fromEntries(
    members.map((username) => [username, { username, password: randomUUID() }]),
  ) as Record<Role, { username: Role; password: string }>;
  const sessions = {} as Record<Role, Awaited<ReturnType<typeof send>>>;
  check(
    (await send(origin, auth + 'status', '', undefined, 200)).body,
    { data: { setup: true } },
    'Empty restaurant',
  );
  const setup = (await readFile(join(api, '.srijika/owner-setup.txt'), 'utf8')).trim();
  if (claim) await claim(setup, users.owner);
  else await send(origin, auth + 'bootstrap', '', { ...users.owner, setup }, 200);
  for (const role of members) {
    const user = users[role];
    if (role !== 'owner') {
      const { cookie } = sessions.owner;
      await send(origin, auth + 'create', cookie, user, 200);
      await send(origin, roles + 'role', cookie, { name: role, permissions: grants[role] }, 200);
      await send(
        origin,
        roles + 'assign',
        cookie,
        { username: role, department: 'global', roles: [role] },
        200,
      );
    }
    const session = await send(origin, auth + 'sign-in', '', user, 200);
    expect(/^sj_session=[a-f0-9]{64}$/u.test(session.cookie)).toBe(true);
    sessions[role] = session;
  }
  return { origin, users, sessions };
}
export type Accounts = Awaited<ReturnType<typeof setup>>;

export async function permissions({ origin, sessions }: Accounts) {
  const admin = '/api/_admin/capabilities?resource=meals';
  const route = '/api/meals';
  for (const path of [admin, route]) await send(origin, path, '', undefined, 403);
  const menu = (await send(origin, route, sessions.owner.cookie, undefined, 200)).body as {
    data: [{ id: string }];
  };
  const detail = route + '/' + menu.data[0].id;
  for (const role of members) {
    const { cookie, body } = sessions[role];
    check(
      (await send(origin, auth + 'me', cookie, undefined, 200)).body,
      body,
      'Continuing ' + role + ' session',
    );
    await send(origin, admin, cookie, undefined, role === 'owner' ? 200 : 403);
    await send(origin, detail, cookie, undefined, role === 'owner' ? 200 : 403);
    for (const resource of ['meals', 'tabs', 'preparations', 'receipts', 'movements']) {
      const path = '/api/' + resource;
      const allowed = role === 'owner' || grants[role].includes('GET ' + path);
      await send(origin, path, cookie, undefined, allowed ? 200 : 403);
    }
    if (role === 'owner') continue;
    for (const resource of ['tabs', 'preparations', 'receipts']) {
      if (grants[role].includes('POST /api/' + resource)) continue;
      const input =
        resource === 'tabs'
          ? { request_key: randomUUID(), meal_id: randomUUID(), quantity: 2 }
          : { tab_id: randomUUID() };
      const reply = await send(origin, '/api/' + resource, cookie, input, 403);
      check(reply.body, { error: 'Operation forbidden.' }, 'Denied ' + resource + ' write');
    }
  }
}
