import { readFile } from 'node:fs/promises';
import { exerciseTeam } from './managed-team.mjs';
import assert from 'node:assert/strict';
import { get as httpGet } from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';

const workspace = resolve(process.argv[2]);
const mount = process.argv[3] ?? '/admin';
const cli = resolve('packages/cli/dist/cli.mjs');
const children = [];
const managed = process.argv.includes('--managed');
async function freePort() {
  const s = createServer();
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const port = s.address().port;
  await new Promise((r) => s.close(r));
  return port;
}
function start(args, cwd, env) {
  const c = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  children.push(c);
  return c;
}
async function ready(url) {
  for (let i = 0; i < 150; i++) {
    try {
      return await fetch(url);
    } catch {
      await delay(200);
    }
  }
  throw new Error('Server did not start.');
}
const initialNote = 'Warehouse collection ' + randomUUID();
const finalNote = 'Dispatched ' + randomUUID();
const reader = randomUUID(),
  editor = randomUUID();
const apiPort = await freePort(),
  webPort = await freePort(),
  disabledPort = await freePort();
const api = 'http://127.0.0.1:' + apiPort,
  web = 'http://127.0.0.1:' + webPort;
const disabled = 'http://127.0.0.1:' + disabledPort;
const nextRoot = join(workspace, 'apps/admin');
const startNext = (port, enabled) =>
  start(
    [
      join(nextRoot, 'node_modules/next/dist/bin/next'),
      'start',
      '--hostname',
      '127.0.0.1',
      '--port',
      String(port),
    ],
    nextRoot,
    {
      SRIJIKA_ADMIN_HOST: '127.0.0.1:' + port,
      SRIJIKA_ADMIN_ENABLED: String(enabled),
      API_ORIGIN: api,
      NEXT_TELEMETRY_DISABLED: '1',
    },
  );
let browser;
try {
  start(
    [cli, 'backend', 'serve', join(workspace, 'apps/api'), '--port', String(apiPort)],
    workspace,
    { SRIJIKA_ADMIN_ENABLED: 'true', ORDERS_READ_TOKEN: reader, ORDERS_EDIT_TOKEN: editor },
  );
  assert.equal((await ready(api + '/api/orders')).status, 403);
  startNext(webPort, true);
  startNext(disabledPort, false);
  await ready(web + mount);
  assert.equal((await ready(disabled + mount + '/orders')).status, 404);
  assert.equal(
    await new Promise((resolve, reject) => {
      httpGet(web + mount, { headers: { host: 'unregistered.example' } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      }).on('error', reject);
    }),
    404,
  );
  browser = await chromium.launch();
  if (managed) {
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    const button = (name) => page.getByRole('button', { name, exact: true });
    const input = (name) => page.getByLabel(name, { exact: true });
    const password = randomUUID();
    const signIn = async (username, secret) => {
      await input('Username').fill(username);
      await input('Password').fill(secret);
      await button('Sign in').click();
      await expect(page.getByRole('heading', { name: 'Resources' })).toBeVisible();
    };
    await page.goto(web + mount);
    await expect(page.getByRole('heading', { name: 'Create your first owner' })).toBeVisible();
    if (process.env.SRIJIKA_SETUP_SCREENSHOT)
      await page.screenshot({ path: process.env.SRIJIKA_SETUP_SCREENSHOT, fullPage: true });
    const code = await readFile(join(workspace, 'apps/api/.srijika/owner-setup.txt'), 'utf8');
    await input('Installation code').fill(code.trim());
    await input('Username').fill('owner');
    await input('New password').fill(password);
    await input('Confirm password').fill(password);
    await button('Create owner').click();
    const recovery = await page.locator('.backup').innerText({ timeout: 6000 });
    await page.getByRole('link', { name: 'Continue to sign in' }).click();
    await signIn('owner', password);
    const user = await exerciseTeam(page);
    await button('Sign out').click();
    await signIn(user.username, user.password);
    await expect(page.getByRole('link', { name: 'Team access' })).toHaveCount(0);
    await page.goto(web + mount + '/orders');
    await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible();
    await expect(button('Create')).toHaveCount(0);
    await button('Sign out').click();
    await expect(button('Sign in')).toBeVisible();
    await page.goto(web + mount);
    await button('Forgot password?').click();
    await input('Username').fill('owner');
    await input('Recovery code').fill(recovery);
    const replacement = randomUUID();
    await input('New password').fill(replacement);
    await input('Confirm password').fill(replacement);
    await button('Reset password').click();
    await page.getByRole('link', { name: 'Continue to sign in' }).click();
    await signIn('owner', replacement);
  } else {
    const staff = await browser.newContext({
      viewport: { width: 1160, height: 780 },
      extraHTTPHeaders: { authorization: 'Bearer ' + editor },
    });
    const page = await staff.newPage();
    await page.goto(web + mount);
    await expect(page).toHaveTitle('Srijika Studio · Administration');
    await expect(page.locator('aside .brand')).toHaveText('Srijika Studio');
    const search = page.getByRole('searchbox', { name: 'Search resources' });
    await search.fill('nothing-here');
    await expect(page.getByText('No matching resources')).toBeVisible();
    await page.getByRole('button', { name: 'Clear search and filters' }).click();
    await page.getByRole('button', { name: 'List view' }).click();
    await expect(page.locator('.directory')).toHaveClass(/rows/);
    await page.getByRole('button', { name: 'Grid view' }).click();
    await page.getByRole('button', { name: 'Dark mode' }).click();
    await page.reload();
    await page.getByRole('button', { name: 'Light mode' }).click();
    await page.getByRole('button', { name: 'Toggle sidebar' }).click();
    await expect(page.locator('aside')).toBeHidden();
    await page.getByRole('button', { name: 'Toggle sidebar' }).click();
    await page.getByRole('link', { name: 'Connections' }).click();
    await page.getByLabel('Search connections').fill('orders.note');
    await page.getByRole('button', { name: 'Explore' }).click();
    await expect(page).toHaveURL(/search=orders.note/);
    await page.getByRole('link', { name: 'orders.note (field)', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'orders.note' })).toBeVisible();
    await expect(
      page.getByRole('list').getByRole('link', { name: 'admin · orders' }),
    ).toBeVisible();
    if (process.env.SRIJIKA_GRAPH_SCREENSHOT)
      await page.screenshot({ path: process.env.SRIJIKA_GRAPH_SCREENSHOT, fullPage: true });
    await page.getByRole('link', { name: 'Administration', exact: true }).click();
    await page
      .getByRole('main')
      .getByRole('link', { name: /^Orders/ })
      .focus();
    await page.keyboard.press('Enter');
    await page.getByText('Filters & sorting').click();
    await page.getByRole('textbox', { name: 'Filter by Note' }).fill(initialNote);
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(page).toHaveURL(new RegExp('filter'));
    await page.getByRole('textbox', { name: 'note', exact: true }).fill(initialNote);
    await page.getByRole('button', { name: 'create', exact: true }).click();
    await expect(page.getByRole('cell', { name: initialNote })).toBeVisible();
    const find = page.getByRole('searchbox', { name: 'Search this page' });
    await find.fill('no-such-order');
    await expect(page.getByText('No matches on this page.')).toBeVisible();
    await find.fill('WAREHOUSE');
    await page.getByRole('row').filter({ hasText: initialNote }).first().getByRole('link').click();
    await expect(page.getByRole('heading', { name: 'Record details' })).toBeVisible();
    const detail = page.url();
    await page.getByRole('textbox', { name: 'note', exact: true }).fill(finalNote);
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText(finalNote, { exact: true })).toBeVisible();
    const narrow = await browser.newContext({
      viewport: { width: 390, height: 844 },
      extraHTTPHeaders: { authorization: 'Bearer ' + reader },
    });
    const read = await narrow.newPage();
    const deniedGraph = await fetch(api + '/api/_admin/graph', {
      headers: { authorization: 'Bearer ' + reader },
    });
    assert.equal(deniedGraph.status, 403);
    const publicGraph = await (
      await fetch(api + '/api/_admin/graph', { headers: { authorization: 'Bearer ' + editor } })
    ).text();
    assert.ok(
      !publicGraph.includes('src/features') &&
        !publicGraph.includes('policy/') &&
        !publicGraph.includes('srijika.server.mjs') &&
        !publicGraph.includes('srijika.server.ts'),
    );
    await read.goto(detail);
    await expect(read.getByText(finalNote, { exact: true })).toBeVisible();
    assert.equal(await read.getByRole('button', { name: 'Save changes' }).count(), 0);
    assert.equal(
      await read.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      true,
    );
    await read.goto(web + mount + '/orders');
    await read.setViewportSize({ width: 320, height: 740 });
    await expect(read.locator('tbody')).toBeVisible();
    assert.equal(
      await read.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      true,
    );
    await read.getByRole('button', { name: 'Open menu' }).click();
    await expect(read.getByRole('dialog')).toBeVisible();
    await expect(read.locator('dialog .brand')).toHaveText('Srijika Studio');
    await read.keyboard.press('Escape');
    await read.getByText('Filters & sorting').click();
    await read.getByRole('textbox', { name: 'Filter by Note' }).fill('Missing order');
    await read.getByRole('button', { name: 'Apply' }).click();
    await expect(read.getByText('No records found.')).toBeVisible();
    assert.equal(
      (
        await fetch(api + '/api/orders', {
          method: 'POST',
          headers: { authorization: 'Bearer ' + reader, 'content-type': 'application/json' },
          body: '{}',
        })
      ).status,
      403,
    );
    const guest = await browser.newPage();
    await guest.goto(detail);
    await expect(guest.getByRole('heading', { name: 'Administration sign-in' })).toBeVisible();
    await guest.getByLabel('Access token').fill(reader);
    await guest.getByRole('button', { name: 'Sign in' }).click();
    await expect(guest.getByRole('heading', { name: 'Record details' })).toBeVisible();
    await guest.getByRole('button', { name: 'Sign out' }).click();
    await expect(guest.getByRole('heading', { name: 'Administration sign-in' })).toBeVisible();
  }
  console.log('Generated admin browser checks passed for ' + mount);
} finally {
  await browser?.close();
  await Promise.all(
    children.map(async (c) => {
      if (c.exitCode === null && c.signalCode === null) {
        const done = once(c, 'exit');
        c.kill('SIGTERM');
        await done;
      }
    }),
  );
}
