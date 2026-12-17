import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, vi } from 'vitest';
import { cancelled, order } from './compatibility/orders.js';
import { checkOwnerAccess } from './compatibility/sessions.js';
import { check, type Host, type IdentityFixture } from './rust-identity.js';
import type { Call } from './rust-operations.js';

const auth = '/api/_modules/auth/';
const roles = '/api/_modules/roles/';
const audit = '/api/_modules/audit/list';
const admin = '/api/_admin/capabilities';
const capabilities = admin + '?resource=orders';
const graph = '/api/_admin/graph';
const orders = '/api/orders';
const list = 'GET /api/orders';
const read = 'GET /api/orders/:id';
const alias = 'GET /api/tickets/:id';
const cancel = 'POST /api/orders/:id/cancel';
const update = 'PATCH /api/orders/:id';
const staff = 'floor.staff';
const limited = 'limited.staff';
const page = { limit: 25, offset: 0, hasMore: false };

function compareHosts(http: Call, direct: Call) {
  return async (
    cookie: string,
    path: string,
    status: number,
    method = 'GET',
    body?: object,
    token = '',
  ) => {
    const request = (call: Call) => call(token, method, path, body, cookie);
    const a = await request(http);
    const b = await request(direct);
    const label = method + ' ' + path;
    expect([a.status, b.status], label).toEqual([status, status]);
    check(a.body, b.body, label + ' HTTP and direct responses');
    return a.body;
  };
}

async function team(fixture: IdentityFixture, direct: Call) {
  const { ts, setupPath, http } = fixture;
  const primary = fixture.go ?? fixture.rust;
  const body = { username: 'owner', password: randomUUID() };
  await ts('status', 200);
  const setup = (await readFile(setupPath, 'utf8')).trim();
  await ts('bootstrap', 200, { body: { ...body, setup } });
  const owner = (await primary('sign-in', 200, { body })).cookie;
  async function member(username: string) {
    const body = { username, password: randomUUID() };
    await primary('create', 200, { cookie: owner, body });
    return (await ts('sign-in', 200, { body })).cookie;
  }
  const session = await member(staff);
  const restricted = await member(limited);
  const alpha = order(randomUUID(), 'Alpha');
  const beta = order(randomUUID(), 'Beta updated');
  for (const row of [alpha, beta])
    await fixture.admin.query(
      "INSERT INTO srijika_data.orders(id,note,internal_note) VALUES($1,$2,'staff only')",
      [row.id, row.note],
    );
  const role = (permissions: string[], host: Host = primary, name = 'Service') =>
    host(roles + 'role', 200, { cookie: owner, body: { name, permissions } });
  const assign = (username: string, names: string[], department = 'global') =>
    primary(roles + 'assign', 200, { cookie: owner, body: { username, department, roles: names } });
  return {
    ...fixture,
    primary,
    owner,
    session,
    restricted,
    alpha,
    beta,
    role,
    assign,
    both: compareHosts(http, direct),
    direct,
  };
}

type Team = Awaited<ReturnType<typeof team>>;

function catalog(body: unknown) {
  const { data } = body as {
    data: { permissions: string[]; routes: { code: string; method: string; path: string }[] };
  };
  for (const route of data.routes) expect(route.code).toBe(route.method + ' ' + route.path);
  return {
    permissions: data.permissions.sort(),
    routes: data.routes.map((route) => route.code).sort(),
  };
}

async function administration(t: Team) {
  const { owner, session, both, ts, disabled } = t;
  checkOwnerAccess((await ts(capabilities, 200, { cookie: owner })).body);
  checkOwnerAccess(await both(owner, capabilities, 200));
  for (const path of [admin, graph]) {
    await both(owner, path, 403, 'GET', undefined, t.reader);
  }
  await both(owner, orders, 403, 'POST', { note: 'no write' }, t.reader);
  for (const call of [t.http, t.direct]) {
    const result = await call(
      t.reader,
      'POST',
      orders,
      { note: 'invalid origin' },
      owner,
      'https://other.invalid',
    );
    check(
      result,
      { status: 403, body: { error: 'Origin denied.' } },
      'Origin checked before provider',
    );
  }
  await disabled(capabilities, 404, { cookie: owner });
  await disabled(graph, 404, { cookie: owner });
  await disabled(roles + 'list', 200, { cookie: owner });
  await disabled('create', 200, {
    cookie: owner,
    body: { username: 'backup', password: randomUUID() },
  });
  await disabled('owner', 200, { cookie: owner, body: { username: 'backup', owner: true } });
  await disabled('active', 200, { cookie: owner, body: { username: 'backup', active: false } });
  await both(owner, admin + '?resource=unknown', 404);
  await both(owner, capabilities + '&id=bad', 404);
  const record = await both(owner, auth + 'list', 200);
  check(record, (await ts('list', 200, { cookie: owner })).body, 'Public account directory');
  const own = catalog(await both(owner, roles + 'list', 200));
  expect(own).toEqual(catalog((await ts(roles + 'list', 200, { cookie: owner })).body));
  expect(own.routes).toEqual(
    expect.arrayContaining([read, list, cancel, alias, update, 'DELETE /api/items/:id']),
  );
  for (const key of ['active', 'owner']) {
    check(
      await both(owner, auth + key, 409, 'POST', { username: 'owner', [key]: false }),
      { error: 'Keep an active owner.' },
      'Preserve the last owner',
    );
  }
  for (const permission of [
    'owner',
    'audit.read',
    '*',
    'admin.*',
    '* /api/orders',
    'GET /api/*',
    'GET /api/orders/*',
    'get /api/orders',
    'DELETE /api/orders/:id',
    'GET /api/orders/' + t.alpha.id,
    'GET /api/absent',
  ]) {
    await both(owner, roles + 'role', 400, 'POST', { name: 'Service', permissions: [permission] });
  }
  for (const endpoint of [auth + 'list', roles + 'list', audit, roles + 'matrix?username=owner'])
    await both(session, endpoint, 403);
  await both(session, roles + 'role', 403, 'POST', { name: 'Service', permissions: [list] });
  await both(session, auth + 'owner', 403, 'POST', { username: staff, owner: true });
}

async function assignments(t: Team) {
  const { session, owner, role, assign, primary, both } = t;
  await primary(roles + 'department', 200, { cookie: owner, body: { name: 'Kitchen' } });
  await role([list, list]);
  await assign(staff, ['Service'], 'Kitchen');
  const matrix = roles + 'matrix';
  const entry = { department: 'Kitchen', role: 'Service', permission: list };
  check(await both(session, matrix, 200), { data: [entry] }, 'Department grant');
  await both(session, orders, 403);
  await assign(staff, ['Service', 'Service']);
  const grants = { data: [entry, { ...entry, department: 'global' }] };
  check(await both(session, matrix, 200), grants, 'Global grant');
  await role([read], primary, 'Other');
  await both(owner, roles + 'assign', 400, 'POST', {
    username: staff,
    department: 'global',
    roles: ['Other', 'Missing'],
  });
  check(
    await both(owner, matrix + '?username=' + staff, 200),
    grants,
    'Rejected assignment rolls back',
  );
  await both(owner, roles + 'role', 400, 'POST', {
    name: 'Service',
    permissions: [read, 'GET /api/*'],
  });
  check(await both(session, matrix, 200), grants, 'Invalid grant preserves existing permissions');
  await assign(staff, [], 'Kitchen');
  check(
    await both(session, matrix, 200),
    { data: grants.data.slice(1) },
    'Only the selected department changes',
  );
}

async function switching(t: Team) {
  const { go, rust, ts, session, both, role, alpha } = t;
  if (!go) return;
  const path = orders + '/' + alpha.id;
  // Make all three changes without issuing a new cookie.
  await role([read], rust);
  await both(session, orders, 403);
  check(await both(session, path, 200), { data: alpha }, 'Grant added from Rust');
  await ts(path, 200, { cookie: session });
  await role([list], go);
  await rust(path, 403, { cookie: session });
  await rust(orders, 200, { cookie: session });
  await ts(orders, 200, { cookie: session });
  await role([], ts);
  await rust(orders, 403, { cookie: session });
  await both(session, orders, 403);
  await role([list], go);
}

async function routes(t: Team) {
  const { alpha, beta, session, owner, role, both, ts, reader } = t;
  const detail = orders + '/' + alpha.id;
  const ticket = '/api/tickets/' + alpha.id;
  const action = detail + '/cancel';
  const input = { grams: 100 };
  const result = { data: [alpha, beta], page };
  check(
    await both('', orders + '?sort=note', 200, 'GET', undefined, reader),
    result,
    'Bearer list',
  );
  await both('', action, 403, 'POST', input, reader);
  await both('', capabilities, 403, 'GET', undefined, reader);
  await t.external(roles + 'list', 404, { cookie: owner });
  await t.external(ticket, 403, { cookie: owner });
  const custom = await t.external(ticket, 200, { headers: { authorization: 'Bearer ' + reader } });
  check(custom.body, { data: alpha }, 'External provider on the alias');
  check(
    await both(session, ticket, 200, 'GET', undefined, reader),
    { data: alpha },
    'Explicit bearer uses the provider',
  );
  await both(session, ticket, 403);
  await both(owner, ticket, 403, 'GET', undefined, 'unknown');
  check(await both(session, orders + '?sort=note', 200), result, 'API-only list');
  await both(session, capabilities, 403);
  await both(session, detail, 403);
  await both(session, orders, 403, 'POST', { note: 'Forbidden' });
  await both(session, action, 403, 'POST', input);
  await role([read], ts);
  await both(session, orders, 403);
  check(await both(session, detail, 200), { data: alpha }, 'Canonical detail');
  await both(session, ticket, 403);
  await role([alias]);
  await both(session, ticket, 403);
  await both(session, detail, 403);
  await role([alias, read]);
  check(await both(session, ticket, 200), { data: alpha }, 'Alias and canonical permissions');
  await ts(ticket, 200, { cookie: session });
  await role([cancel]);
  await both(session, detail, 403);
  const expected = { data: cancelled(alpha) };
  check(await both(session, action, 200, 'POST', input), expected, 'Custom action');
  check(
    (await ts(action, 200, { cookie: session, body: input })).body,
    expected,
    'TypeScript action',
  );
  check((await ts(detail, 200, { cookie: owner })).body, expected, 'Persisted action');
  await role([], ts);
  await both(session, action, 403, 'POST', input);
}

function restrictedOperations(visible: boolean) {
  const field = {
    type: 'text',
    nullable: true,
    writable: true,
    filter: true,
    sort: true,
    read: true,
    write: false,
  };
  const operation = {
    fields: {
      id: { ...field, type: 'uuid', nullable: false, writable: false, filter: false, sort: false },
      note: field,
    },
  };
  const operations = { list: operation, ...(visible && { read: operation, update: operation }) };
  return { resources: { orders: { operations } }, canManage: false, canExplore: true };
}

async function restrictions(t: Team) {
  const { alpha, beta, both, restricted, role, primary, assign } = t;
  const grants = [list, read, alias, update, cancel, 'POST /api/orders', 'GET /api/items'];
  await role([...grants, 'admin.access', 'admin.graph'], primary, 'Limited');
  await assign(limited, ['Limited']);
  const row = { id: beta.id, note: beta.note };
  check(await both(restricted, orders, 200), { data: [row], page }, 'Record and field scope');
  check(await both(restricted, orders + '/' + beta.id, 200), { data: row }, 'Restricted detail');
  check(await both(restricted, '/api/tickets/' + beta.id, 200), { data: row }, 'Scoped alias');
  await both(restricted, orders + '/' + alpha.id, 404);
  await both(restricted, '/api/tickets/' + alpha.id, 404);
  await both(restricted, orders + '?filter.status=cancelled', 400);
  await both(restricted, '/api/items', 403);
  await both(restricted, orders, 403, 'POST', { note: 'New' });
  await both(restricted, orders + '/' + beta.id + '/cancel', 403, 'POST', { grams: 100 });
  await both(restricted, orders + '?sort=internal_note', 400);
  check(
    await both(restricted, orders + '/' + beta.id, 400, 'PATCH', { note: 'Changed' }),
    { error: 'Field cannot be written: note' },
    'Policy overrides update grant',
  );
  check(await both(restricted, admin, 200), restrictedOperations(true), 'Visible fields');
  check(
    await both(restricted, capabilities + '&id=' + alpha.id, 200),
    restrictedOperations(false),
    'Hidden row controls',
  );
  check(
    await both(restricted, capabilities + '&id=' + beta.id, 200),
    restrictedOperations(true),
    'Visible row controls',
  );
  const contents = (await both(restricted, graph, 200)) as {
    nodes: { id: string }[];
    edges: { from: string; to: string }[];
    revision: string;
  };
  const ids = contents.nodes.map(({ id }) => id);
  expect(contents.revision).toMatch(/^[0-9a-f]{64}$/);
  expect(contents.edges.length).toBeGreaterThan(0);
  for (const edge of contents.edges) {
    expect(ids).toContain(edge.from);
    expect(ids).toContain(edge.to);
  }
  expect(ids).toContain('orders/field/note');
  expect(ids).not.toContain('orders/field/status');
  expect(ids).not.toContain('orders/field/internal_note');
  expect(ids).not.toContain('items');
  await assign(limited, []);
  await both(restricted, orders, 403);
  await both(restricted, admin, 403);
  await both(restricted, graph, 403);
}

async function controls(t: Team) {
  const { owner, session, both, role, ts, direct } = t;
  await role(['admin.graph']);
  await both(session, admin, 403);
  await both(session, graph, 403);
  await role(['admin.access']);
  check(
    await both(session, admin, 200),
    { resources: {}, canManage: false, canExplore: false },
    'Admin without API access',
  );
  await both(session, graph, 403);
  await both(session, orders, 403);
  const edit = await direct(
    '',
    'POST',
    roles + 'role',
    { name: 'Service', permissions: [list, 'admin.access', 'admin.graph'] },
    owner,
  );
  expect(edit.status).toBe(200);
  const rights = await both(session, admin, 200);
  check(
    rights,
    (await ts(admin, 200, { cookie: session })).body,
    'Admin with list and graph access',
  );
  expect(rights).toMatchObject({ canManage: false, canExplore: true });
  await both(session, orders, 200);
  await both(session, graph, 200);
  await both(session, roles + 'list', 403);
  await both(session, audit, 403);
  await both(session, auth + 'list', 403);
  await both(session, roles + 'assign', 403, 'POST', {
    username: staff,
    department: 'global',
    roles: ['Other'],
  });
  await role([]);
  await both(session, orders, 403);
  await both(session, admin, 403);
  await both(session, graph, 403);
}

async function disable(t: Team) {
  const { primary, ts, owner, session, role, both } = t;
  await role([list, 'admin.access']);
  await both(session, orders, 200);
  await both(session, admin, 200);
  const toggle = (active: boolean) =>
    primary('active', 200, { cookie: owner, body: { username: staff, active } });
  await toggle(false);
  await both(session, auth + 'me', 401);
  await ts('me', 401, { cookie: session });
  await both(session, orders, 403);
  await both(session, admin, 403);
  await both(owner, roles + 'assign', 400, 'POST', {
    username: staff,
    department: 'global',
    roles: ['Service'],
  });
  await toggle(true);
  await both(session, auth + 'me', 401);
  const activities = await both(owner, audit, 200);
  check(activities, (await ts(audit, 200, { cookie: owner })).body, 'Shared audit history');
  if (t.go)
    check(
      activities,
      (await t.rust(audit, 200, { cookie: owner })).body,
      'Shared Rust audit history',
    );
  const events = (activities as { data: { event: string }[] }).data.map(({ event }) => event);
  expect(events).toEqual(
    expect.arrayContaining(['roles.role', 'roles.assign', 'roles.department', 'auth.active']),
  );
}

async function serviceCredentials({ ts, reader, owner, beta }: Team) {
  // The managed TypeScript starter grants its storefront token only the list route.
  vi.stubEnv('ORDERS_READ_TOKEN', reader);
  const headers = { authorization: 'Bearer ' + reader };
  const ticket = '/api/tickets/' + beta.id;
  await ts(orders, 200, { headers });
  await ts(ticket, 403, { cookie: owner, headers });
  await ts(admin, 403, { cookie: owner, headers });
  await ts(ticket, 403, { cookie: owner, headers: { authorization: 'Bearer unknown' } });
  await ts(ticket, 200, { cookie: owner });
}

export async function verifyPermissions(fixture: IdentityFixture) {
  await fixture.direct(async (direct) => {
    const current = await team(fixture, direct);
    await administration(current);
    await assignments(current);
    await switching(current);
    await routes(current);
    await controls(current);
    await restrictions(current);
    await disable(current);
    await serviceCredentials(current);
  });
}
