import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Locator, type Page } from 'playwright';

interface Account {
  username: string;
  password: string;
}
type Users = Record<'waiter' | 'kitchen' | 'cashier' | 'owner', Account>;
const button = (page: Page | Locator, name: string) =>
  page.getByRole('button', { name, exact: true });
const title = (page: Page, name: string) =>
  page.getByRole('heading', { name, exact: true, level: 1 }).waitFor();
const row = (page: Page, id: string) => page.locator('li[data-id="' + id + '"]');

async function login(page: Page, user: Account, heading: string, role?: string) {
  await page.goto(role ? '/staff/' : '/admin');
  if (role) await page.getByRole('combobox', { name: 'Station', exact: true }).selectOption(role);
  await page.getByLabel('Username', { exact: true }).fill(user.username);
  await page.getByLabel('Password', { exact: true }).fill(user.password);
  await button(page, 'Sign in').click();
  await title(page, heading);
  const cookie = (await page.context().cookies()).find((c) => c.name === 'sj_session');
  assert(cookie?.httpOnly && cookie.path === '/' && cookie.sameSite === 'Strict');
  if (role) {
    await page.getByRole('heading', { name: 'Lemon rice' }).waitFor();
    assert.equal(await page.locator('#price').textContent(), '$12.50');
    assert.equal(await button(page, 'Send to kitchen').isVisible(), role === 'Waiter');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  }
}

async function leave(page: Page) {
  await button(page, 'Sign out').click();
  await button(page, 'Sign in').waitFor();
  assert(!(await page.context().cookies()).some((c) => c.name === 'sj_session'));
}

async function create(page: Page, trigger: Locator, resource: string) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/' + resource && r.request().method() === 'POST',
    ),
    trigger.click(),
  ]);
  assert.equal(response.status(), 201);
  const { data } = (await response.json()) as {
    data: { id: string; tab_id?: string; total_cents?: number; quantity?: number };
  };
  assert.match(data.id, /^[\da-f-]{36}$/u);
  return data;
}

async function verifyAdmin(page: Page, tab: string, receipt: string, stock: number) {
  for (const [resource, id, expected] of [
    ['Meals', 'Lemon rice', ['1250', String(stock)]],
    ['Tabs', tab, ['paid', '2500']],
    ['Receipts', receipt, [tab, '2500']],
    ['Movements', tab, ['-2']],
  ] as const) {
    await page.getByRole('link', { name: resource, exact: true }).first().click();
    const record = page.locator('tr').filter({ has: page.locator('td[title="' + id + '"]') });
    await record.waitFor();
    if (resource === 'Meals') {
      const search = page.getByLabel('Search this page', { exact: true });
      await search.fill('Missing dish');
      await record.waitFor({ state: 'detached' });
      await search.fill('lemon rice');
      await record.waitFor();
    }
    for (const value of expected)
      await record
        .locator('td[title="' + value + '"]')
        .first()
        .waitFor();
  }
}

export async function verifyBrowser(origin: string, users: Users, screenshots?: string) {
  const browser = await chromium.launch();
  let phase = 'launch';
  try {
    const page = await browser.newPage({ baseURL: origin, viewport: { width: 1344, height: 900 } });
    page.setDefaultTimeout(10000);
    const shot = async (name: string) => {
      if (!screenshots) return;
      await mkdir(screenshots, { recursive: true });
      await page.screenshot({ path: join(screenshots, name + '.png'), fullPage: true });
    };
    let sdk = false;
    page.on('response', (r) => {
      if (r.url() === origin + '/staff/client.mjs' && r.ok()) sdk = true;
    });
    phase = 'waiter sign in';
    await login(page, users.waiter, 'New order', 'Waiter');
    assert(sdk);
    const stock = Number((await page.locator('#stock').innerText()).split(' ')[0]);
    assert(stock >= 2);
    phase = 'staff access check';
    await page.goto('/admin');
    await title(page, 'Access denied');
    await page.goto('/staff/');
    await title(page, 'New order');
    phase = 'place order';
    await button(page, 'Increase quantity').click();
    assert.equal(await page.locator('#total').innerText(), '$25.00');
    await shot('staff-waiter');
    const tab = await create(page, button(page, 'Send to kitchen'), 'tabs');
    assert.equal(tab.quantity, 2);
    assert.equal(tab.total_cents, 2500);
    const line = row(page, tab.id);
    await line.locator('.placed').waitFor();
    assert.equal(await line.locator('.amount').innerText(), '$25.00');
    await leave(page);

    phase = 'kitchen';
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, users.kitchen, 'Kitchen queue', 'Kitchen');
    const ready = button(line, 'Mark ready');
    await ready.waitFor();
    await shot('staff-kitchen');
    const prepared = await create(page, ready, 'preparations');
    assert.equal(prepared.tab_id, tab.id);
    await line.locator('.ready').waitFor();
    await leave(page);

    phase = 'cashier';
    await page.setViewportSize({ width: 1344, height: 900 });
    await login(page, users.cashier, 'Checkout', 'Cashier');
    const receipt = await create(page, button(line, 'Collect $25.00'), 'receipts');
    assert.equal(receipt.tab_id, tab.id);
    assert.equal(receipt.total_cents, 2500);
    await line.locator('.paid').waitFor();
    await line
      .getByText('Receipt #' + receipt.id.slice(0, 8).toUpperCase(), { exact: true })
      .waitFor();
    assert.equal(await line.getByRole('button').count(), 0);
    assert.equal(await page.locator('#stock').innerText(), stock - 2 + ' in stock');
    await shot('staff-cashier');
    await leave(page);

    phase = 'owner admin';
    await login(page, users.owner, 'Resources');
    await verifyAdmin(page, tab.id, receipt.id, stock - 2);
    await shot('admin');
    await leave(page);
    return { tabId: tab.id, receiptId: receipt.id };
  } catch (error) {
    fail(phase, error);
  } finally {
    await browser.close();
  }
}

function fail(phase: string, error: unknown): never {
  // Suppress browser action logs, which can include the ephemeral login fields.
  const location =
    error instanceof Error ? error.stack?.match(/browser\.ts:\d+:\d+/u)?.[0] : undefined;
  throw new Error(
    'Restaurant browser failed during ' + phase + (location ? ' at ' + location : '') + '.',
  );
}
