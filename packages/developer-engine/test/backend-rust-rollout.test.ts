import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import {
  planBackendMigration,
  readMigrations,
  verifyBackendRuntime,
} from '../src/backend/migrations.js';
import { cancelled, checkOrders, order } from './compatibility/orders.js';
import { checkOwnerAccess, checkSessions } from './compatibility/sessions.js';
import { check, workspace } from './rust-identity.js';
import { bounded, prepare, release, tokens, type Client } from './rust-operations.js';
import { withPostgres } from './rust-postgres.js';
import { artifacts, client, withHono, withRust, type Rollout } from './rust-rollout.js';
import { drain, restored, snapshot } from './rust-rollout-postgres.js';

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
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

async function baseline(origin: string, config: Rollout, sdk: Client) {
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

type State = Awaited<ReturnType<typeof baseline>>;

async function parity(origin: string, state: State, completed = false) {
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
  for (const [path, status, cookie, body] of [
    ['/api/orders?sort=note', 200, member.cookie, expected],
    [detail, 403, member.cookie, forbidden],
    [caps, 403, member.cookie, { error: 'Administration access required.' }],
    ['/api/orders', 403, '', forbidden],
    ['/api/orders?filter.internal_note=test', 400, owner.cookie, { error: 'Unknown query field.' }],
    ['/api/tickets/' + beta.id, 200, owner.cookie, { data: rows[1] }],
  ] as const) {
    check((await request(origin, path, status, cookie)).json, body, path);
  }
}

it.runIf(process.env['SRIJIKA_TEST_RUST'] === '1' && !!bin)(
  'restores a populated Hono backup, drains a live Rust cancellation and rolls back without replaying effects',
  async () => {
    const work = await realpath(await mkdtemp(join(tmpdir(), 'orders-rollout-')));
    onTestFinished(() => rm(work, { recursive: true, force: true }));
    await mkdir(join(work, 'empty'));
    const example = await prepare(work);
    const binary = await release(example, work);
    await withPostgres(work, bin!, async (source) => {
      const api = await workspace(work, source.admin, source.url, example);
      const { sdk, history, migrations } = await artifacts(work, api, example);
      const config = { work, api, binary, history, runtime: source.runtime, tokens: tokens() };
      const blank = await snapshot(bin!, source);
      expect(blank.history).toEqual(migrations.map(({ id, checksum }) => ({ id, checksum })));
      await restored(bin!, work, source, 'clean', async (clean) => {
        expect(await snapshot(bin!, clean)).toEqual(blank);
        const fresh = { ...config, runtime: clean.runtime };
        let native: State;
        await withRust(fresh, async (origin) => {
          native = await baseline(origin, fresh, sdk);
          await parity(origin, native);
        });
        await withHono(fresh, async (origin) => parity(origin, native));
      });

      let state: State;
      await withHono(config, async (origin) => {
        state = await baseline(origin, config, sdk);
        await parity(origin, state);
      });
      await source.admin.query("UPDATE srijika_data.orders SET internal_note='staff only'");
      const backup = await snapshot(bin!, source);
      expect(backup.summaries).toMatchObject({
        orders: { count: 2 },
        accounts: { count: 2 },
        sessions: { count: 2 },
      });
      await restored(bin!, work, source, 'staging', async (copy) => {
        expect(await snapshot(bin!, copy)).toEqual(backup);
        const rollout = { ...config, runtime: copy.runtime };
        await withHono(rollout, async (origin) => parity(origin, state));
        await withRust(rollout, async (origin, stop) => {
          await parity(origin, state);
          await drain(copy.admin, origin, stop, state.sdkClient.orders, state.beta);
        });
        const after = await snapshot(bin!, copy);
        expect(after.summaries['orders']?.count).toBe(2);
        expect(after).toEqual({
          ...backup,
          summaries: { ...backup.summaries, orders: after.summaries['orders'] },
        });
        await withHono(rollout, async (origin) => {
          await parity(origin, state, true);
          // A caller that missed the first receipt must receive the persisted result.
          const retry = await state.sdkClient.orders.cancel({
            id: state.beta.id,
            input: { grams: 250 },
          });
          expect(retry).toEqual({ data: cancelled(state.beta) });
          await parity(origin, state, true);
        });
        const rows = await copy.admin.query('SELECT * FROM srijika_data.orders ORDER BY note');
        expect(rows.rows).toEqual(
          [state.alpha, cancelled(state.beta)].map((row) => ({
            ...row,
            internal_note: 'staff only',
          })),
        );
        expect(await snapshot(bin!, copy)).toEqual(after);
        expect((await verifyBackendRuntime(api, 'typescript', copy.runtime)).verified).toBe(true);
      });
      expect(await snapshot(bin!, source)).toEqual(backup);
      expect(await readMigrations(api)).toEqual(migrations);
      expect((await planBackendMigration(api, { dryRun: true })).id).toBeNull();
    });
  },
  540_000,
);
