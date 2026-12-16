import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';

const role = 'Order desk';
const note = 'Beta updated';
const list = 'GET /api/orders';
const items = 'GET /api/items';
const createOrder = 'POST /api/orders';
const read = 'GET /api/orders/:id';
const alias = 'GET /api/tickets/:id';
const edit = 'PATCH /api/orders/:id';
const cancel = 'POST /api/orders/:id/cancel';
const entry = 'admin.access';
const graph = 'admin.graph';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
const row = (page: Page) => page.getByRole('row').filter({ hasText: note });

async function seed(owner: Page, url: string) {
  await owner.goto(url + '/orders');
  for (const value of ['Outside scope', note]) {
    await owner.getByRole('textbox', { name: 'note', exact: true }).fill(value);
    await button(owner, 'create').click();
    await expect(owner.getByRole('cell', { name: value, exact: true })).toBeVisible();
  }
  const href = await row(owner).getByRole('link').getAttribute('href');
  const id = href?.split('/').at(-1);
  assert(id && /^[a-f0-9-]{36}$/u.test(id));
  return id;
}

async function confirm(page: Page, label: string) {
  await Promise.all([
    page.waitForEvent('dialog').then((dialog) => dialog.accept()),
    button(page, label).click(),
  ]);
  if (label === 'Suspend account') await expect(button(page, 'Reactivate account')).toBeVisible();
  else await expect(page.locator('.team .saved')).toBeVisible();
}

async function grants(owner: Page, url: string, codes: string[], create = false) {
  await owner.goto(url + '/team-access?tab=roles');
  const choose = owner.getByRole('combobox', { name: 'Role', exact: true });
  await choose.selectOption(create ? '' : role);
  if (create) await owner.getByLabel('Role name').fill(role);
  for (const code of [entry, graph, list, items, read, alias, createOrder, edit, cancel]) {
    const check = owner.locator('input[name="permissions"][value="' + code + '"]');
    await check.setChecked(codes.includes(code));
  }
  if (create) {
    await button(owner, 'Create role').click();
    await expect(button(owner, 'Save permissions')).toBeVisible();
  } else {
    await confirm(owner, 'Save permissions');
  }
}

async function invite(owner: Page, url: string, username: string) {
  const password = randomUUID();
  await owner.goto(url + '/team-access');
  await button(owner, 'Add member').click();
  await owner.getByLabel('Username', { exact: true }).fill(username);
  await owner.getByLabel('New password').fill(password);
  await button(owner, 'Create account').click();
  await expect(owner.getByRole('combobox', { name: 'Department', exact: true })).toHaveValue(
    'global',
  );
  await owner.getByRole('checkbox', { name: role }).check();
  await button(owner, 'Save roles').click();
  await expect(owner.locator('.team .saved')).toBeVisible();
  return { username, password };
}

async function signIn(page: Page, url: string, member: Awaited<ReturnType<typeof invite>>) {
  await page.goto(url);
  await page.getByLabel('Username', { exact: true }).fill(member.username);
  await page.getByLabel('Password', { exact: true }).fill(member.password);
  await button(page, 'Sign in').click();
}

async function staff(
  owner: Page,
  url: string,
  origin: string,
  member: Awaited<ReturnType<typeof invite>>,
) {
  const browser = owner.context().browser();
  assert(browser);
  const page = await browser.newPage();
  page.setDefaultTimeout(10_000);
  await signIn(page, url, member);
  await expect(heading(page, 'Resources')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Team access' })).toHaveCount(0);
  const cookie = (await page.context().cookies()).find((c) => c.name === 'srijika-admin-user');
  assert(cookie);
  const session = 'sj_session=' + cookie.value;
  async function request(path: string, status: number, patch?: string) {
    const response = await fetch(origin + '/api/' + path, {
      headers: {
        cookie: session,
        origin,
        'content-type': 'application/json',
      },
      ...(patch !== undefined && { method: 'PATCH', body: JSON.stringify({ note: patch }) }),
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, status);
    return (await response.json()) as { data: Record<string, unknown> };
  }
  return { page, request };
}

async function limitedAccess(owner: Page, url: string, origin: string, id: string) {
  await grants(owner, url, [entry, graph, list, items, read, createOrder, edit, cancel]);
  const limited = await invite(owner, url, 'limited.staff');
  const { page, request } = await staff(owner, url, origin, limited);
  await page.goto(url + '/orders');
  await expect(row(page)).toBeVisible();
  await expect(page.getByText('Outside scope')).toHaveCount(0);
  await expect(page.locator('#create')).toHaveCount(0);
  await expect(page.getByRole('columnheader')).toHaveCount(2);
  await row(page).getByRole('link').click();
  await expect(heading(page, 'Record details')).toBeVisible();
  await expect(page.locator('dt')).toHaveCount(2);
  await expect(page.locator('#update')).toHaveCount(0);
  await expect(button(page, 'Save changes')).toHaveCount(0);
  await expect(page.locator('#cancel')).toHaveCount(0);
  assert.deepEqual((await request('orders/' + id, 200)).data, { id, note });
  await request('orders/' + id, 400, 'Out of scope');
  await request('items', 403);
  await page.getByRole('link', { name: 'Connections' }).click();
  await expect(heading(page, 'Connections')).toBeVisible();
  const nodes = page.getByRole('navigation', { name: 'Matching nodes' });
  await expect(nodes.getByText('orders.note (field)', { exact: true })).toBeVisible();
  await expect(nodes.getByText(/items|orders\.(internal_note|status|cancel)/u)).toHaveCount(0);
  await confirm(owner, 'Suspend account');
  await request('_modules/auth/me', 401);
  await signIn(page, url, limited);
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Invalid login.');
  await page.close();
}

async function cancelOrder(page: Page, url: string, id: string) {
  await page.goto(url + '/orders/' + id);
  await expect(page.getByRole('link', { name: 'Connections' })).toBeVisible();
  await page.getByLabel('Action input (JSON)').fill('{"grams":100}');
  await page.getByRole('checkbox', { name: 'Confirm cancel for ' + id }).check();
  await button(page, 'cancel').click();
  await expect(page.locator('#cancel .success')).toHaveText('Saved.');
  await expect(page.locator('dd').filter({ hasText: 'cancelled' })).toBeVisible();
}

export async function exerciseTeam(
  owner: Page,
  url: string,
  origin: string,
  phase: (name: string) => void,
) {
  phase('order creation');
  const id = await seed(owner, url);
  phase('list-only role');
  await owner.getByRole('link', { name: 'Team access' }).click();
  await expect(heading(owner, 'Team access')).toBeVisible();
  await grants(owner, url, [entry, list], true);
  const member = await invite(owner, url, 'desk.staff');
  const { page, request } = await staff(owner, url, origin, member);
  await page.goto(url + '/orders');
  await expect(row(page)).toBeVisible();
  await expect(row(page).getByRole('link')).toHaveCount(0);
  await expect(page.locator('#create')).toHaveCount(0);
  await expect(button(page, 'create')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Connections' })).toHaveCount(0);
  await request('orders/' + id, 403);
  phase('detail and alias grants');
  await grants(owner, url, [entry, list, read, alias, edit]);
  await page.reload();
  await row(page).getByRole('link').click();
  await expect(button(page, 'Save changes')).toBeVisible();
  await expect(page.locator('#cancel')).toHaveCount(0);
  assert.equal((await request('tickets/' + id, 200)).data['id'], id);
  phase('field restrictions and account suspension');
  await limitedAccess(owner, url, origin, id);
  phase('custom action');
  await grants(owner, url, [entry, graph, list, read, alias, cancel]);
  await cancelOrder(page, url, id);
  assert.equal((await request('orders/' + id, 200)).data['cancel_count'], 1);
  phase('revoking a canonical grant');
  await grants(owner, url, [entry, list, alias]);
  await request('orders/' + id, 403);
  await request('tickets/' + id, 403);
  await page.goto(url + '/orders');
  await expect(row(page)).toBeVisible();
  await expect(row(page).getByRole('link')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Connections' })).toHaveCount(0);
  phase('API-only access');
  await grants(owner, url, [list]);
  await request('orders', 200);
  await request('_admin/capabilities', 403);
  await signIn(page, url, member);
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'This account does not have admin access.',
  );
  await page.close();
  await owner.goto(url);
}
