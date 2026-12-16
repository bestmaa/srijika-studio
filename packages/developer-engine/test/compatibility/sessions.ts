import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const auth = '/api/_modules/auth/';
const permissions = '/api/_admin/capabilities?resource=orders';

function sessionCookie(headers: Headers, active: boolean) {
  const cookies = headers.getSetCookie();
  assert.equal(cookies.length, 1, 'Expected a single session cookie');
  const [pair = '', ...flags] = cookies[0]!.split(/;\s*/);
  const shape = active ? /^sj_session=[a-f0-9]{64}$/ : /^sj_session=$/;
  assert.ok(shape.test(pair), 'Unexpected session cookie format');
  const expected = [
    'HttpOnly',
    'SameSite=Strict',
    'Secure',
    'Path=/',
    active ? 'Max-Age=28800' : 'Max-Age=0',
  ];
  assert.ok(isDeepStrictEqual(flags.sort(), expected.sort()), 'Unexpected session attributes');
  return pair;
}

export async function checkSessions(
  baseUrl: string,
  username: string,
  password: string,
): Promise<void> {
  async function request(path: string, status: number, cookie = '', input?: object) {
    const res = await fetch(baseUrl.replace(/\/$/, '') + path, {
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      headers: { ...(cookie && { cookie }), ...(input && { 'content-type': 'application/json' }) },
      ...(input && { method: 'POST', body: JSON.stringify(input) }),
    });
    assert.equal(res.status, status, path);
    assert.ok(
      /^application\/json(?:;|$)/i.test(res.headers.get('content-type') ?? ''),
      'Expected JSON at ' + path,
    );
    // Keep response bodies and cookie values out of failures, even on malformed responses.
    const body: unknown = await res.json().catch(() => {
      throw new Error('Expected JSON at ' + path);
    });
    return { body, headers: res.headers };
  }

  async function checkDenied(cookie = '') {
    const { body } = await request(permissions, 403, cookie);
    assert.ok(
      isDeepStrictEqual(body, { error: 'Administration access required.' }),
      'Unexpected permissions denial',
    );
  }

  const status = await request(auth + 'status', 200);
  assert.ok(
    isDeepStrictEqual(status.body, { data: { setup: false } }),
    'Owner setup should be closed',
  );
  await checkDenied();
  const rejected = await request(auth + 'sign-in', 401, '', { username, password: randomUUID() });
  assert.ok(
    isDeepStrictEqual(rejected.body, { error: 'Invalid login.' }),
    'Unexpected failed login response',
  );
  assert.ok(!rejected.headers.has('set-cookie'), 'Failed login issued a cookie');

  const login = await request(auth + 'sign-in', 200, '', { username, password });
  const cookie = sessionCookie(login.headers, true);
  const id = (login.body as { data?: { id?: unknown } } | null)?.data?.id;
  assert.ok(
    typeof id === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id),
    'Expected an owner UUID',
  );
  const identity = { data: { id, username: username.toLowerCase(), owner: true } };
  assert.ok(isDeepStrictEqual(login.body, identity), 'Unexpected public identity at sign-in');
  const me = await request(auth + 'me', 200, cookie);
  assert.ok(isDeepStrictEqual(me.body, identity), 'Unexpected session identity');
  const { body } = await request(permissions, 200, cookie);
  checkOwnerAccess(body);

  const logout = await request(auth + 'sign-out', 200, cookie, {});
  sessionCookie(logout.headers, false);
  assert.ok(isDeepStrictEqual(logout.body, { data: null }), 'Unexpected sign-out response');
  const revoked = await request(auth + 'me', 401, cookie);
  assert.ok(
    isDeepStrictEqual(revoked.body, { error: 'Sign in first.' }),
    'Unexpected revoked session response',
  );
  await checkDenied(cookie);
}

export function checkOwnerAccess(body: unknown) {
  const operation = (write: boolean) => ({
    fields: Object.fromEntries(
      ['id', 'note', 'status', 'shipping_cents', 'cancel_count'].map((key) => [
        key,
        {
          type:
            key === 'id'
              ? 'uuid'
              : key === 'shipping_cents' || key === 'cancel_count'
                ? 'integer'
                : 'text',
          nullable: key !== 'id',
          writable: key === 'note',
          filter: key === 'note' || key === 'status',
          sort: key === 'note' || key === 'status',
          read: true,
          write: write && key === 'note',
        },
      ]),
    ),
  });
  const operations = {
    list: operation(false),
    read: operation(false),
    create: operation(true),
    update: operation(true),
    cancel: operation(false),
  };
  const expected = { resources: { orders: { operations } }, canManage: true, canExplore: true };
  assert.ok(isDeepStrictEqual(body, expected), 'Unexpected Orders permissions or field visibility');
}
