import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'vitest';
import { cancelled, checkOrders, order } from './compatibility/orders.js';
import { checkOwnerAccess, checkSessions } from './compatibility/sessions.js';
import { check } from './rust-identity.js';
import { bounded, type Client } from './rust-operations.js';
import { client, type Rollout } from './rust-rollout.js';

const auth = '/api/_modules/auth/';
const roles = '/api/_modules/roles/';
const caps = '/api/_admin/capabilities?resource=orders';

async function request(origin: string, path: string, status: number, cookie = '', body?: object) {
  const res = await bounded(origin + path, {
    headers: { ...(cookie && { cookie }), ...(body && { 'content-type': 'application/json' }) },
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
  });
  expect(res.status, path).toBe(status);
  const json: unknown = await res.json().catch(() => {
    throw new Error('Malformed response at ' + path);
  });
  const pair = res.headers.get('set-cookie')?.split(';')[0] ?? '';
  return { json, cookie: pair };
}

export async function baseline(origin: string, config: Rollout, sdk: Client) {
  const credentials = { username: 'owner', password: randomUUID() };
  const staff = { username: 'service', password: randomUUID() };
  check(
    (await request(origin, auth + 'status', 200)).json,
    { data: { setup: true } },
    'Clean setup',
  );
  const setup = (await readFile(join(config.api, '.srijika/owner-setup.txt'), 'utf8')).trim();
  await request(origin, auth + 'bootstrap', 200, '', { ...credentials, setup });
  await checkSessions(origin, credentials.username, credentials.password);
  await checkOrders({ baseUrl: origin, ...credentials, ...config.tokens });
  const owner = await request(origin, auth + 'sign-in', 200, '', credentials);
  await request(origin, auth + 'create', 200, owner.cookie, staff);
  await request(origin, roles + 'role', 200, owner.cookie, {
    name: 'List',
    permissions: ['GET /api/orders'],
  });
  await request(origin, roles + 'assign', 200, owner.cookie, {
    username: staff.username,
    department: 'global',
    roles: ['List'],
  });
  const member = await request(origin, auth + 'sign-in', 200, '', staff);
  const sdkClient = client(sdk, owner.cookie);
  sdkClient.pointAt(origin);
  const { data } = await sdkClient.orders.list({ query: { sort: 'note' } });
  expect(data).toHaveLength(2);
  const alpha = cancelled(order(data[0]!.id, 'Alpha'));
  const beta = order(data[1]!.id, 'Beta updated');
  expect(data).toEqual([alpha, beta]);
  return { owner, member, sdkClient, alpha, beta };
}

export type State = Awaited<ReturnType<typeof baseline>>;

export async function parity(origin: string, state: State, completed = false) {
  const { owner, member, alpha, beta, sdkClient } = state;
  sdkClient.pointAt(origin);
  const rows = [alpha, completed ? cancelled(beta) : beta];
  const expected = { data: rows, page: { limit: 25, offset: 0, hasMore: false } };
  expect(await sdkClient.orders.list({ query: { sort: 'note' } })).toEqual(expected);
  for (const row of rows)
    expect(await sdkClient.orders.read({ id: row.id })).toEqual({ data: row });
  for (const session of [owner, member]) {
    check(
      (await request(origin, auth + 'me', 200, session.cookie)).json,
      session.json,
      'Preserved account',
    );
  }
  checkOwnerAccess((await request(origin, caps, 200, owner.cookie)).json);
  const detail = '/api/orders/' + beta.id;
  const forbidden = { error: 'Operation forbidden.' };
  check(
    (await request(origin, detail + '/cancel', 403, member.cookie, { grams: 80 })).json,
    forbidden,
    'List-only session cannot cancel',
  );
  for (const [path, status, cookie, body] of [
    ['/api/orders?sort=note', 200, member.cookie, expected],
    [detail, 403, member.cookie, forbidden],
    ['/api/tickets/' + beta.id, 403, member.cookie, forbidden],
    [caps, 403, member.cookie, { error: 'Administration access required.' }],
    ['/api/orders', 403, '', forbidden],
    ['/api/orders?filter.internal_note=test', 400, owner.cookie, { error: 'Unknown query field.' }],
    ['/api/tickets/' + beta.id, 200, owner.cookie, { data: rows[1] }],
  ] as const) {
    check((await request(origin, path, status, cookie)).json, body, path);
  }
}

export async function amend(origin: string, state: State, note: string): Promise<State> {
  state.sdkClient.pointAt(origin);
  const beta = { ...state.beta, note };
  const result = await state.sdkClient.orders.update({ id: beta.id, input: { note } });
  expect(result).toEqual({ data: beta });
  return { ...state, beta };
}

export async function retry(origin: string, state: State) {
  await parity(origin, state, true);
  // A caller that missed the first receipt must receive the persisted result, even with new input.
  const result = await state.sdkClient.orders.cancel({ id: state.beta.id, input: { grams: 250 } });
  expect(result).toEqual({ data: cancelled(state.beta) });
  await parity(origin, state, true);
}
