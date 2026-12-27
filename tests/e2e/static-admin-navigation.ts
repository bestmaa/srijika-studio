import assert from 'node:assert/strict';
import { expect, type Page, type Request } from '@playwright/test';

type Step = (name: string) => void;
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });

export async function navigation(page: Page, origin: string, mount: string, step: Step) {
  const sidebar = await page.locator('.sidebar').elementHandle();
  const bar = await page.locator('.topbar').elementHandle();
  const requests: string[] = [];
  const record = (req: Request) => requests.push(new URL(req.url()).pathname);
  page.on('request', record);
  step('keyboard and pointer intent avoid private reads');
  const team = link(page, 'Team access');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      value: { saveData: true },
    });
  });
  await team.focus();
  await team.hover();
  await link(page, 'Overview').focus();
  assert.equal(requests.length, 0);
  await page.evaluate(() => {
    Reflect.deleteProperty(navigator, 'connection');
  });
  const code = page.waitForResponse(origin + mount + '/team.js');
  await team.focus();
  assert.equal((await code).status(), 200);
  await link(page, 'Overview').hover();
  await team.hover();
  await expect(team).toBeFocused();
  await expect(page).toHaveURL(origin + mount);
  assert.deepEqual(requests.slice(), [mount + '/team.js']);
  step('preserved shell during Team access and history changes');
  await link(page, 'Team access').press('Enter');
  const roles = link(page, 'Roles & API access');
  await expect(roles).toBeVisible();
  assert.equal(requests.filter((path) => path === mount + '/team.js').length, 1);
  requests.length = 0;
  await roles.press('Enter');
  await expect(page.getByRole('button', { name: 'Create role' })).toBeVisible();
  const api = requests.filter((path) => path.startsWith('/api/'));
  assert.deepEqual(api.sort(), [
    '/api/_admin/capabilities',
    '/api/_modules/auth/me',
    '/api/_modules/roles/list',
  ]);
  await expect(page).toHaveURL(origin + mount + '/team-access?tab=roles');
  const proof = process.env['SRIJIKA_ADMIN_PROOF'];
  if (proof) await page.screenshot({ path: proof, fullPage: true });
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Add account' })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('button', { name: 'Create role' })).toBeVisible();
  await expect(roles).toHaveAttribute('aria-current', 'page');
  assert(await sidebar?.evaluate((element) => element.isConnected));
  assert(await bar?.evaluate((element) => element.isConnected));
  assert(!requests.includes(mount + '/admin.json'));

  step('superseded requests and failed navigation');
  const endpoint = origin + '/api/_modules/auth/list';
  const waiting = page.waitForRequest(endpoint);
  let resume!: () => void;
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route(
    endpoint,
    async (route) => {
      await gate;
      await route.continue();
    },
    { times: 1 },
  );
  await link(page, 'Members').click();
  await waiting;
  await expect(page.getByRole('status')).toHaveText('Loading workspace…');
  await link(page, 'Overview').click();
  const overview = page.getByRole('heading', { name: 'Resources', level: 1 });
  await expect(overview).toBeVisible();
  const done = page.waitForResponse(endpoint);
  resume();
  await (await done).finished();
  await expect(overview).toBeVisible();
  await expect(page).toHaveTitle('Resources · Test Kitchen');
  await page.route(origin + '/api/_modules/roles/list', (route) => route.abort(), { times: 1 });
  await link(page, 'Team access').click();
  await expect(page.getByRole('heading', { name: 'Workspace unavailable' })).toBeVisible();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(roles).toBeVisible();
  assert(await sidebar?.evaluate((element) => element.isConnected));

  step('external and modified links retain browser behavior');
  const handled = await page.evaluate(() => {
    const menu = document.querySelector('a[data-workspace]')!;
    const results: boolean[] = [];
    for (const kind of ['external', 'download', 'tab', 'modified']) {
      const anchor = menu.cloneNode() as HTMLAnchorElement;
      if (kind === 'external') anchor.href = 'https://example.invalid/';
      if (kind === 'download') anchor.download = 'file';
      if (kind === 'tab') anchor.target = '_blank';
      menu.after(anchor);
      document.addEventListener(
        'click',
        (event) => {
          results.push(event.defaultPrevented);
          event.preventDefault();
        },
        { once: true },
      );
      anchor.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: kind === 'modified' }),
      );
      anchor.remove();
    }
    return results;
  });
  assert.deepEqual(handled, [false, false, false, false]);
  await link(page, 'Overview').click();
  await expect(overview).toBeVisible();
  page.off('request', record);
  step('optional panel loading and recovery');
  const graph = origin + mount + '/graph.js';
  await page.route(graph, (route) => route.abort());
  await link(page, 'Connections').click();
  const reload = page.getByRole('button', { name: 'Reload panel' });
  await expect(reload).toBeVisible();
  assert(await sidebar?.evaluate((element) => element.isConnected));
  await page.unroute(graph);
  await reload.click();
  await expect(page.getByRole('heading', { name: 'Connections', level: 1 })).toBeVisible();
  await link(page, 'Overview').click();
  await expect(overview).toBeVisible();
}
