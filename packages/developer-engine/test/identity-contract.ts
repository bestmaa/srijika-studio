import { createHash, randomUUID } from 'node:crypto';
import { chmod, link, lstat, readFile, rename, symlink, unlink } from 'node:fs/promises';
import { expect, vi } from 'vitest';
import { check, type Host, type IdentityFixture as NativeFixture } from './rust-identity.js';

type IdentityFixture = Omit<NativeFixture, 'rust' | 'http'> & {
  native: Host;
  verifyLinks?: boolean;
};

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const username = 'studio.owner';
const orders = '/api/orders';
const capabilities = '/api/_admin/capabilities?resource=orders';
type Identity = { id: string; username: string; owner: boolean };
type Credentials = { username: string; password: string };

function hosts({ ts, native, go }: IdentityFixture) {
  return go ? [ts, native, go] : [ts, native];
}

function recoveryKey(body: unknown, account?: Identity) {
  const recovery = (body as { data: { recovery: string } }).data.recovery;
  expect(/^[a-f0-9]{64}$/.test(recovery), 'Recovery key format').toBe(true);
  check(body, { data: { ...account, recovery } }, 'Recovery response');
  return recovery;
}

async function deny(
  host: Host,
  route: string,
  status: number,
  body: object,
  error: string,
  cookie = '',
) {
  check((await host(route, status, { body, cookie })).body, { error }, route);
}

async function bootstrap(fixture: IdentityFixture) {
  const { disabled, admin, setupPath } = fixture;
  const primary = fixture.go ?? fixture.native;
  const backends = hosts(fixture);
  const credentials = { username: username.toUpperCase(), password: randomUUID() };
  await disabled('status', 404);
  await disabled('bootstrap', 404, { body: { ...credentials, setup: randomUUID() } });
  await expect(lstat(setupPath)).rejects.toMatchObject({ code: 'ENOENT' });
  await deny(primary, 'bootstrap', 400, credentials, 'Invalid setup');
  await deny(
    primary,
    'bootstrap',
    403,
    { ...credentials, setup: randomUUID() },
    'Check the installation code.',
  );
  check((await primary('status', 200)).body, { data: { setup: true } }, 'First setup');
  const stat = await lstat(setupPath);
  expect(stat.isFile() && (stat.mode & 0o777) === 0o600).toBe(true);
  const file = await readFile(setupPath, 'utf8');
  expect(/^[0-9a-f]{48}\n$/.test(file), 'Private installation code').toBe(true);
  const setup = file.trim();
  const body = { ...credentials, setup };
  await chmod(setupPath, 0o644);
  await deny(primary, 'bootstrap', 403, body, 'Check the installation code.');
  await chmod(setupPath, 0o600);
  if (fixture.go || fixture.verifyLinks) {
    const copy = setupPath + '.copy';
    await link(setupPath, copy);
    await deny(primary, 'bootstrap', 403, body, 'Check the installation code.');
    await unlink(copy);
    await rename(setupPath, copy);
    await symlink(copy, setupPath);
    await deny(primary, 'bootstrap', 403, body, 'Check the installation code.');
    await rename(copy, setupPath);
  }
  for (const host of backends)
    check((await host('status', 200)).body, { data: { setup: true } }, 'Shared setup');
  await deny(
    primary,
    'bootstrap',
    403,
    { ...body, setup: 'x'.repeat(48) },
    'Check the installation code.',
  );
  await deny(
    primary,
    'bootstrap',
    400,
    { ...body, password: 'short' },
    'Use 12 to 256 characters.',
  );
  await primary('bootstrap', 403, { body, headers: { origin: 'https://other.invalid' } });
  await primary('bootstrap', 415, { body, headers: { 'content-type': 'text/plain' } });
  check(await readFile(setupPath, 'utf8'), file, 'Failed attempts preserve the local proof');

  // Force the new runtime to lead, then observe every contender waiting on the same lock.
  await admin.query('BEGIN');
  let attempts;
  try {
    await admin.query("SET LOCAL idle_in_transaction_session_timeout='8s'");
    await admin.query("SELECT pg_advisory_xact_lock(hashtext('srijika.backend.modules'))");
    const queued = (count: number) =>
      vi.waitFor(
        async () => {
          const waits = await admin.query(`
            SELECT pid FROM pg_locks WHERE locktype='advisory' AND NOT granted
              AND pg_backend_pid()=ANY(pg_blocking_pids(pid))
          `);
          expect(waits.rowCount).toBeGreaterThanOrEqual(count);
        },
        { interval: 20, timeout: 2500 },
      );
    const initial = Promise.allSettled([primary('bootstrap', 200, { body })]);
    await queued(1);
    const rivals = Promise.allSettled(
      backends.map((host, index) =>
        deny(
          host,
          'bootstrap',
          409,
          { ...body, username: 'other' + index },
          'Owner already configured.',
        ),
      ),
    );
    attempts = Promise.all([initial, rivals]);
    await queued(backends.length + 1);
  } finally {
    await admin.query('ROLLBACK');
  }
  const [[winner], rivals] = await attempts;
  if (winner.status === 'rejected') throw winner.reason;
  for (const reply of rivals) if (reply.status === 'rejected') throw reply.reason;
  const response = winner.value.body;
  const id = (response as { data: { id: string } }).data.id;
  expect(uuid.test(id)).toBe(true);
  const user = { id, username, owner: true };
  const recovery = recoveryKey(response, user);
  await expect(lstat(setupPath)).rejects.toMatchObject({ code: 'ENOENT' });
  for (const host of backends) {
    check((await host('status', 200)).body, { data: { setup: false } }, 'Setup closed');
    await deny(host, 'bootstrap', 409, body, 'Owner already configured.');
  }
  const accounts = await admin.query('SELECT id,username,owner,active FROM srijika_data.accounts');
  check(accounts.rows, [{ id, username, owner: 1, active: 1 }], 'Single active owner');
  check(
    (await admin.query('SELECT name FROM srijika_data.departments')).rows,
    [{ name: 'global' }],
    'Initial department',
  );
  return { user, credentials, recovery, setup };
}

async function login(host: Host, body: Credentials, user: Identity, previous = '') {
  const reply = await host('sign-in', 200, { body, cookie: previous });
  check(reply.body, { data: user }, 'Sign-in identity');
  return reply.cookie;
}

async function me(host: Host, cookie: string, user?: Identity) {
  const reply = await host('me', user ? 200 : 401, {
    cookie: 'theme=dark; ' + cookie + '; lang=en',
  });
  check(reply.body, user ? { data: user } : { error: 'Sign in first.' }, 'Session identity');
}

async function logout(host: Host, cookie: string) {
  check((await host('sign-out', 200, { body: {}, cookie })).body, { data: null }, 'Sign-out');
}

async function continuity(fixture: IdentityFixture, user: Identity, credentials: Credentials) {
  const { native: peer, go, ts, disabled, external, reader, admin } = fixture;
  const primary = go ?? peer;
  const backends = hosts(fixture);
  const sessions: string[] = [];
  await fixture.direct(async (call) => {
    const prefix = '/api/_modules/auth/';
    const session = await call('', 'POST', prefix + 'sign-in', credentials);
    expect(session.status).toBe(200);
    const cookie = session.headers?.['set-cookie']?.split(';')[0] ?? '';
    expect(/^sj_session=[a-f0-9]{64}$/u.test(cookie)).toBe(true);
    sessions.push(cookie);
    for (const backend of backends) await me(backend, cookie, user);
    expect((await call('', 'GET', orders, undefined, cookie)).status).toBe(200);
    expect((await call('unknown', 'GET', orders, undefined, cookie)).status).toBe(403);
    const revoked = await call('', 'POST', prefix + 'sign-out', {}, cookie);
    expect(revoked.status).toBe(200);
    expect(revoked.headers?.['set-cookie']?.includes('Max-Age=0')).toBe(true);
    for (const backend of backends) await me(backend, cookie);
    expect((await call('', 'GET', orders, undefined, cookie)).status).toBe(403);
  });
  const native = await login(primary, credentials, user);
  const browser = await login(ts, credentials, user);
  sessions.push(native, browser);
  for (const backend of backends) {
    await me(backend, native, user);
    await me(backend, browser, user);
  }
  await primary(orders, 200, { cookie: browser });
  await primary(orders, 403, { cookie: browser, headers: { authorization: 'Bearer unknown' } });
  await ts(orders, 200, { cookie: native });
  if (go) {
    const legacy = await login(peer, credentials, user);
    sessions.push(legacy);
    await me(ts, legacy, user);
    await me(go, legacy, user);
    await go(orders, 403, { cookie: legacy, headers: { authorization: 'Bearer unknown' } });
    await go(orders, 403, {
      cookie: legacy,
      headers: { authorization: 'Bearer ' + reader },
      body: { note: 'denied' },
    });
    const id = randomUUID();
    await admin.query("INSERT INTO srijika_data.orders(id,note) VALUES ($1,'Lunch')", [id]);
    const alias = '/api/tickets/' + id;
    const expected = await ts(alias, 200, { cookie: legacy });
    for (const host of [go, peer])
      check(
        (await host(alias, 200, { cookie: legacy })).body,
        expected.body,
        'Alias with shared session',
      );
    await logout(go, legacy);
    for (const backend of backends) await me(backend, legacy);
  }
  await primary(capabilities, 403);
  await disabled(capabilities, 404, { cookie: browser });
  const start = Date.now();
  const headless = await login(disabled, credentials, user);
  const finish = Date.now();
  sessions.push(headless);
  await disabled(orders, 200, { cookie: headless });
  for (const backend of backends) await me(backend, headless, user);
  await external('status', 404);
  for (const route of ['bootstrap', 'reset', 'recover', 'sign-out'])
    await external(route, 404, { body: credentials, cookie: native });
  await external('sign-in', 404, { body: credentials });
  await external('me', 404, { cookie: native });
  await external(orders, 403, { cookie: native });
  await external(orders, 200, { headers: { authorization: 'Bearer ' + reader } });
  const rotated = await login(primary, credentials, user, browser);
  sessions.push(rotated);
  expect(rotated !== browser).toBe(true);
  for (const backend of backends) await me(backend, browser);
  await primary('sign-out', 403, {
    body: {},
    cookie: native,
    headers: { origin: 'https://other.invalid' },
  });
  await me(ts, native, user);
  await logout(ts, native);
  for (const backend of backends) await me(backend, native);
  await primary(orders, 403, { cookie: native });
  await logout(primary, rotated);
  for (const backend of backends) await me(backend, rotated);
  const hash = createHash('sha256').update(headless.slice('sj_session='.length)).digest('hex');
  const expired = await admin.query(
    "UPDATE srijika_data.sessions SET expires='1' WHERE digest=$1 AND expires::bigint BETWEEN $2 AND $3",
    [hash, start + 28_800_000 - 1000, finish + 28_800_000 + 1000],
  );
  expect(expired.rowCount).toBe(1);
  for (const backend of backends) await me(backend, headless);
  await primary(orders, 403, { cookie: headless });
  return sessions.map((cookie) => cookie.slice('sj_session='.length));
}

async function rotate(fixture: IdentityFixture, owner: Awaited<ReturnType<typeof bootstrap>>) {
  const { ts } = fixture;
  const primary = fixture.go ?? fixture.native;
  const backends = hosts(fixture);
  const { user, credentials, setup } = owner;
  // Consume each recovery key on a different runtime and replay the old key on its issuer.
  const keys = [owner.recovery];
  const passwords: string[] = [credentials.password];
  let current: Credentials = credentials;
  const invalid = 'Invalid recovery details.';
  await deny(primary, 'recover', 403, { ...current, recovery: setup }, invalid);
  for (const [index, issuer] of backends.entries()) {
    const other = backends.at(index - 1)!;
    const cookie = await login(other, current, user);
    const password = randomUUID() + '🍋';
    const body = { username, password, recovery: keys.at(-1)! };
    const replacement = recoveryKey((await issuer('recover', 200, { body })).body);
    expect(keys.includes(replacement)).toBe(false);
    keys.push(replacement);
    passwords.push(password);
    await deny(other, 'recover', 403, body, invalid);
    for (const host of backends) await me(host, cookie);
    await deny(other, 'sign-in', 401, current, 'Invalid login.');
    current = { username, password };
  }
  const old = await login(ts, current, user);
  const native = await login(primary, current, user);
  const reset = { username, password: randomUUID() };
  await deny(primary, 'reset', 401, reset, 'Sign in first.');
  const result = await primary('reset', 200, { body: reset, cookie: old });
  check(result.body, { data: { ...user, active: true } }, 'Owner reset');
  for (const host of backends) {
    await me(host, old);
    await me(host, native);
    await deny(host, 'recover', 403, { ...current, recovery: keys.at(-1)! }, invalid);
  }
  const latest = await login(ts, reset, user);
  const fresh = { username, password: randomUUID() };
  await ts('reset', 200, { body: fresh, cookie: latest });
  for (const host of backends) await me(host, latest);
  const cookie = await login(primary, fresh, user);
  const secrets = [
    setup,
    ...keys,
    ...passwords,
    reset.password,
    fresh.password,
    cookie.split('=')[1]!,
  ];
  return { cookie, secrets };
}

async function staff(fixture: IdentityFixture, owner: string) {
  const { ts, admin } = fixture;
  const primary = fixture.go ?? fixture.native;
  const body = { username: 'floor.staff', password: randomUUID() };
  const reply = await ts('create', 200, { body, cookie: owner });
  const member = (reply.body as { data: Identity }).data;
  expect(uuid.test(member.id) && !member.owner).toBe(true);
  const cookie = await login(primary, body, member);
  for (const host of hosts(fixture)) await me(host, cookie, member);
  await primary(orders, 403, { cookie });
  await deny(primary, 'reset', 403, body, 'Owner required.', cookie);
  // Leave the session row present so disabled-account checks cannot rely on deletion.
  await admin.query('UPDATE srijika_data.accounts SET active=0 WHERE id=$1', [member.id]);
  for (const host of hosts(fixture)) await me(host, cookie);
  await deny(primary, 'sign-in', 401, body, 'Invalid login.');
  return { id: member.id, password: body.password, session: cookie.slice('sj_session='.length) };
}

async function throttle(fixture: IdentityFixture) {
  const { admin } = fixture;
  const backends = hosts(fixture);
  const body = { username: 'not.registered', password: randomUUID() };
  for (let i = 0; i < 8; i++) {
    await deny(backends[i % backends.length]!, 'sign-in', 401, body, 'Invalid login.');
  }
  for (const host of backends) {
    await deny(host, 'sign-in', 429, body, 'Try again in five minutes.');
  }
  const previous = new Date(Date.now() - 301_000).toISOString();
  const moved = await admin.query(
    "UPDATE srijika_data.activity SET created=$1 WHERE subject='unknown' AND event='auth.denied'",
    [previous],
  );
  expect(moved.rowCount).toBe(8);
  await deny(fixture.go ?? fixture.native, 'sign-in', 401, body, 'Invalid login.');
  return body.password;
}

interface Audit {
  actor: string;
  event: string;
  subject: string;
  created: string;
  correlation: string;
}

async function audit(fixture: IdentityFixture, owner: string, member: string, secrets: string[]) {
  const { rows } = await fixture.admin.query<Audit>('SELECT * FROM srijika_data.activity');
  const encoded = JSON.stringify(rows);
  expect(
    secrets.some((value) => encoded.includes(value)),
    'Audit records contain a secret',
  ).toBe(false);
  const permitted = [owner, member];
  for (const row of rows) {
    expect([...permitted, 'setup', 'anonymous'].includes(row.actor)).toBe(true);
    expect([...permitted, 'unknown'].includes(row.subject)).toBe(true);
    expect(uuid.test(row.correlation)).toBe(true);
    expect(Number.isFinite(Date.parse(row.created))).toBe(true);
    if (row.event === 'auth.denied') check(row.actor, 'anonymous', 'Denial actor');
  }
  const count = (event: string) => rows.filter((row) => row.event === 'auth.' + event).length;
  expect(count('bootstrap')).toBe(1);
  expect(count('recover')).toBe(fixture.go ? 3 : 2);
  expect(count('reset')).toBe(2);
  expect(count('sign-in')).toBeGreaterThan(2);
  expect(count('sign-out')).toBe(fixture.go ? 4 : 3);
  expect(count('denied')).toBe(fixture.go ? 13 : 12);
}

export async function verifyIdentity(input: IdentityFixture | NativeFixture) {
  const fixture: IdentityFixture = 'rust' in input ? { ...input, native: input.rust } : input;
  const owner = await bootstrap(fixture);
  const tokens = await continuity(fixture, owner.user, owner.credentials);
  const { cookie, secrets } = await rotate(fixture, owner);
  const member = await staff(fixture, cookie);
  secrets.push(...tokens, member.password, member.session, await throttle(fixture));
  await audit(fixture, owner.user.id, member.id, secrets);
}
