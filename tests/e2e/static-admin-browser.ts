import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import { expect, type Page, type Request } from '@playwright/test';

import type * as Notes from './static-admin-note.js';
const notes = (await import(
  new URL('./static-admin-note.ts', import.meta.url).href
)) as typeof Notes;
import type * as Navigation from './static-admin-navigation.js';
const navigation = (await import(
  new URL('./static-admin-navigation.ts', import.meta.url).href
)) as typeof Navigation;
import type * as Graph from './static-admin-graph.js';
const graph = (await import(
  new URL('./static-admin-graph.ts', import.meta.url).href
)) as typeof Graph;

export const mount = '/ops/desk';
export const brand = 'Test Kitchen';
const orders = mount + '/resources/orders';
const auth = '/api/_modules/auth/';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const title = (page: Page, name: string) =>
  page.getByRole('heading', { name, level: 1, exact: true });
type Step = (label: string) => void;
type Account = { username: string; password: string };

export async function disabled(page: Page, origin: string) {
  for (const path of [
    mount,
    orders,
    mount + '/admin.js',
    mount + '/team.js',
    mount + '/graph.js',
    '/api/_admin/capabilities',
    '/api/_admin/graph',
    auth + 'status',
  ]) {
    const response = await page.goto(origin + path);
    assert.equal(response?.status(), 404);
    await expect(button(page, 'Create owner')).toHaveCount(0);
  }
}

async function setup(page: Page, proof: string, owner: Account) {
  const code = field(page, 'Installation code');
  await expect(code).toBeVisible();
  await code.fill((await readFile(proof, 'utf8')).trim());
  await field(page, 'Username').fill(owner.username);
  await field(page, 'New password').fill(owner.password);
  await button(page, 'Create owner').click();
  await button(page, 'Continue to sign in').click();
  await expect(button(page, 'Sign in')).toBeVisible();
  await assert.rejects(access(proof), { code: 'ENOENT' });
}

async function signIn(page: Page, account: Account, heading = 'Resources') {
  await field(page, 'Username').fill(account.username);
  await field(page, 'Password').fill(account.password);
  await button(page, 'Sign in').click();
  await expect(title(page, heading)).toBeVisible();
  const cookie = (await page.context().cookies()).find((item) => item.name === 'sj_session');
  assert(cookie && cookie.httpOnly && cookie.sameSite === 'Strict' && cookie.path === '/');
  assert(cookie.expires > Date.now() / 1000);
  return cookie;
}

async function records(page: Page, origin: string, step: Step, extended: boolean) {
  step('resource search');
  const search = field(page, 'Search resources');
  const list = page.getByRole('main').getByRole('link', { name: 'Orders', exact: true });
  await expect(list).toBeVisible();
  await search.fill('nonexistent');
  await expect(list).toBeHidden();
  await search.fill('ord');
  await list.click();
  await expect(page).toHaveURL(origin + orders);
  step('record creation');
  await link(page, 'New record').click();
  await expect(page).toHaveURL(origin + orders + '/new');
  await expect(field(page, 'Preview note while saving')).toHaveCount(0);
  const note = field(page, 'Note');
  await note.fill('Window table');
  if (extended) {
    await field(page, 'Paid').selectOption('false');
    await field(page, 'Details').fill('First floor\nWindow');
  }
  await button(page, 'Create record').click();
  await expect(page).toHaveURL(origin + orders);
  const record = page.getByText('Window table', { exact: true });
  const searchPage = field(page, 'Search this page');
  await expect(record).toBeVisible();
  await searchPage.fill('Patio');
  await expect(record).toBeHidden();
  await searchPage.fill('window');
  await expect(record).toBeVisible();

  step('direct record navigation and refresh');
  const path = await link(page, 'Edit').getAttribute('href');
  assert(path?.startsWith(orders + '/') && /^[a-f0-9-]{36}$/u.test(path.slice(orders.length + 1)));
  await page.goto(origin + path);
  await expect(note).toHaveValue('Window table');
  await expect(field(page, 'Internal Note')).toHaveCount(0);
  await page.reload();
  await expect(note).toHaveValue('Window table');
  if (extended) {
    await expect(field(page, 'Paid')).toHaveValue('false');
    await expect(field(page, 'Details')).toHaveValue('First floor\nWindow');
  }
  await notes.notePreview(page, origin + path, step);
  step('record update');
  await note.fill('Patio table');
  const patch = page.waitForRequest((req) => req.method() === 'PATCH');
  await button(page, 'Save changes').click();
  assert.deepEqual((await patch).postDataJSON(), { note: 'Patio table' });
  await expect(page).toHaveURL(origin + orders);
  await page.reload();
  await expect(page.getByText('Patio table', { exact: true })).toBeVisible();
  await expect(page.getByText('Window table', { exact: true })).toHaveCount(0);
}

async function team(page: Page, origin: string, staff: Account, step: Step) {
  step('team access');
  await link(page, 'Team access').click();
  await expect(page).toHaveURL(origin + mount + '/team-access');
  await expect(title(page, 'Team access')).toBeVisible();
  await field(page, 'Username').fill(staff.username);
  await field(page, 'Initial password').fill(staff.password);
  await button(page, 'Add account').click();
  await expect(page.getByText(staff.username, { exact: true }).first()).toBeVisible();

  step('authorized graph');
  await link(page, 'Connections').click();
  await expect(page).toHaveURL(origin + mount + '/graph');
  await expect(title(page, 'Connections')).toBeVisible();
  const search = field(page, 'Search nodes');
  const result = page
    .getByRole('navigation', { name: 'Matching nodes' })
    .getByRole('link', { name: /orders/i })
    .first();
  await search.fill('orders');
  await expect(result).toBeVisible();
  await search.fill('nonexistent');
  await expect(result).toBeHidden();
  await search.fill('orders');
  await result.click();
  await expect(page).toHaveURL(/\/graph\?node=.+/u);
  await expect(page.getByRole('heading', { name: /orders/i, level: 2 })).toBeVisible();
  await graph.inspect(page, step);
}

async function expired(page: Page, origin: string, owner: Account, step: Step) {
  step('browser session expiry');
  const login = button(page, 'Sign in');
  const cookie = await signIn(page, owner);
  const context = page.context();
  await context.addCookies([{ ...cookie, expires: Date.now() / 1000 + 1 }]);
  await expect
    .poll(async () => (await context.cookies()).some((c) => c.name === cookie.name))
    .toBe(false);
  // Returning to a visible tab must clear the expired view without manual navigation.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(login).toBeVisible();
  await expect(link(page, 'Team access')).toHaveCount(0);

  step('server session revocation');
  const session = await signIn(page, owner);
  // Revoke independently. The browser still holds the old cookie until the next request.
  const response = await fetch(origin + auth + 'sign-out', {
    method: 'POST',
    body: '{}',
    headers: { 'Content-Type': 'application/json', cookie: 'sj_session=' + session.value, origin },
  });
  assert(response.ok);
  await response.arrayBuffer();
  await page.goto(origin + orders);
  await expect(login).toBeVisible();
  await expect(page.getByText('Patio table')).toHaveCount(0);
}

async function denied(page: Page, origin: string, staff: Account) {
  await page.goto(origin + mount);
  await signIn(page, staff, 'Access denied');
  for (const path of [mount + '/graph', mount + '/team-access', orders]) {
    await page.goto(origin + path);
    await expect(title(page, 'Access denied')).toBeVisible();
    await expect(link(page, 'Team access')).toHaveCount(0);
    await expect(page.getByText('Patio table')).toHaveCount(0);
  }
  for (const path of ['/api/_admin/graph', '/api/_admin/capabilities', '/api/orders']) {
    assert.equal((await page.request.get(origin + path)).status(), 403);
  }
}

async function grantReader(owner: Page, username: string) {
  const role = 'Order readers';
  await link(owner, 'Team access').click();
  await link(owner, 'Roles & API access').click();
  await field(owner, 'Role name').fill(role);
  for (const name of ['Open admin panel', 'GET /api/orders', 'GET /api/orders/:id']) {
    await owner.getByRole('checkbox', { name, exact: true }).check();
  }
  await button(owner, 'Create role').click();
  await expect(button(owner, 'Save permissions')).toBeVisible();
  await link(owner, 'Members').click();
  await button(owner, 'Manage ' + username).click();
  await expect(owner.getByRole('combobox', { name: 'Department', exact: true })).toHaveValue(
    'global',
  );
  await field(owner, role).check();
  await button(owner, 'Save roles').click();
  await expect(
    owner.getByText('Roles saved for ' + username + ' in global.', { exact: true }),
  ).toBeVisible();
}

async function restricted(owner: Page, origin: string, staff: Account, step: Step) {
  const browser = owner.context().browser();
  assert(browser);
  const reader = await browser.newPage();
  reader.setDefaultTimeout(10_000);
  try {
    step('staff denial');
    await denied(reader, origin, staff);
    step('assigning a read-only role');
    await grantReader(owner, staff.username);
    step('restricted access with the same staff session');
    await reader.reload();
    await expect(reader.getByText('Patio table', { exact: true })).toBeVisible();
    for (const name of ['Team access', 'Connections', 'New record', 'Edit']) {
      await expect(link(reader, name)).toHaveCount(0);
    }
    await link(reader, 'View').click();
    await expect(title(reader, 'Record details')).toBeVisible();
    await expect(button(reader, 'Save changes')).toHaveCount(0);
    await expect(field(reader, 'Preview note while saving')).toHaveCount(0);
    const id = new URL(reader.url()).pathname.split('/').at(-1);
    assert(id && /^[a-f0-9-]{36}$/u.test(id));
    const update = await reader.request.patch(origin + '/api/orders/' + id, {
      headers: { origin },
      data: { note: 'Denied update' },
    });
    assert.equal(update.status(), 403);
    await reader.goto(origin + mount + '/graph');
    await expect(title(reader, 'Access denied')).toBeVisible();
    assert.equal((await reader.request.get(origin + '/api/_admin/graph')).status(), 403);
    await graph.filtered(owner, reader, step);
  } finally {
    await reader.context().close();
  }
}

export async function exercise(
  page: Page,
  origin: string,
  proof: string,
  step: Step,
  extended: boolean,
) {
  const owner = { username: 'owner', password: randomUUID() };
  const staff = { username: 'desk.member', password: randomUUID() };
  let scriptError = false;
  page.on('pageerror', () => {
    scriptError = true;
  });
  step('owner setup');
  assert.equal((await page.request.get(origin + '/admin')).status(), 404);
  const [style, document] = await Promise.all([
    page.waitForResponse(origin + mount + '/admin.css'),
    page.goto(origin + mount),
  ]);
  assert.equal(document?.status(), 200);
  assert.equal(style.status(), 200);
  assert.match(style.headers()['content-type'] ?? '', /^text\/css/u);
  await setup(page, proof, owner);
  step('owner sign-in');
  const startup: string[] = [];
  const track = (req: Request) => startup.push(new URL(req.url()).pathname);
  page.on('request', track);
  const session = await signIn(page, owner);
  page.off('request', track);
  assert.deepEqual(
    startup.filter((path) => path.startsWith('/api/')),
    [auth + 'sign-in', auth + 'me', '/api/_admin/capabilities'],
  );
  await expect(page.getByText(brand, { exact: true }).first()).toBeVisible();
  assert(!startup.includes(mount + '/team.js') && !startup.includes(mount + '/graph.js'));
  await navigation.navigation(page, origin, mount, step);
  await records(page, origin, step, extended);
  await team(page, origin, staff, step);
  await restricted(page, origin, staff, step);
  step('sign-out');
  await button(page, 'Sign out').click();
  await expect(button(page, 'Sign in')).toBeVisible();
  assert(!(await page.context().cookies()).some((c) => c.name === session.name));
  const response = await fetch(origin + auth + 'me', {
    headers: { cookie: 'sj_session=' + session.value },
  });
  assert.equal(response.status, 401);
  await response.arrayBuffer();
  await page.goto(origin + mount);
  await expired(page, origin, owner, step);
  step('browser errors');
  assert(!scriptError);
}
