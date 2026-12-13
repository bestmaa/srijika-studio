import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';

export async function exerciseTeam(page) {
  const username = 'reader-' + randomUUID().slice(0, 8);
  const password = randomUUID();
  const role = 'Order reader';
  const button = (name) => page.getByRole('button', { name, exact: true });
  const link = (name) => page.getByRole('link', { name, exact: true });
  const permission = (code) => page.locator('input[name="permissions"][value="' + code + '"]');
  await link('Team access').click();
  await link('Roles & API access').click();
  await page.getByRole('combobox', { name: 'Role', exact: true }).selectOption('');
  await page.getByLabel('Role name').fill(role);
  await permission('admin.access').check();
  await permission('GET /api/orders').check();
  const search = page.getByRole('searchbox', { name: 'Filter by method or URL' });
  await search.fill('/:id');
  await expect(permission('GET /api/orders')).toBeHidden();
  await permission('GET /api/orders/:id').check();
  await button('Create role').click();
  await expect(button('Save permissions')).toBeVisible();
  await page.reload();
  await expect(permission('admin.access')).toBeChecked();
  await expect(permission('GET /api/orders')).toBeChecked();
  await expect(permission('GET /api/orders/:id')).toBeChecked();
  await expect(permission('POST /api/orders')).not.toBeChecked();
  await page.evaluate(() => window.scrollTo(0, 0));
  if (process.env.SRIJIKA_TEAM_SCREENSHOT)
    await page.screenshot({ path: process.env.SRIJIKA_TEAM_SCREENSHOT, fullPage: true });

  await link('Members').click();
  await button('Add member').click();
  await page.getByLabel('Username', { exact: true }).fill(username);
  await page.getByLabel('New password').fill(password);
  await button('Create account').click();
  await expect(page.getByRole('combobox', { name: 'Department', exact: true })).toHaveValue(
    'global',
  );
  await page.getByRole('checkbox', { name: role }).check();
  await button('Save roles').click();
  await expect(page.locator('.team .saved')).toBeVisible();
  await page.reload();
  await page
    .getByRole('searchbox', { name: 'Search usernames, roles or departments' })
    .fill(username);
  await expect(page.getByText(role + ' · global', { exact: true })).toBeVisible();
  await button('Manage ' + username).click();
  await expect(page.getByRole('checkbox', { name: role })).toBeChecked();
  await link('Security history').click();
  await expect(page.getByText('roles.assign', { exact: true }).first()).toBeVisible();
  await link('Overview').click();
  await expect(page.getByRole('heading', { name: 'Resources' })).toBeVisible();
  return { username, password };
}
