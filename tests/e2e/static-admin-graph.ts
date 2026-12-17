import assert from 'node:assert/strict';
import { expect, type Page } from '@playwright/test';

const endpoint = '/api/_admin/graph';
const nodes = (page: Page) => page.getByRole('navigation', { name: 'Matching nodes' });
const results = (page: Page) => page.getByRole('list', { name: 'Reachable nodes' });
type Step = (phase: string) => void;

async function selectNode(page: Page, id: string) {
  const search = page.getByLabel('Search nodes');
  await search.fill(id);
  const match = nodes(page).getByRole('link');
  await expect(match).toHaveCount(1);
  await expect(page.getByText('1 result', { exact: true }).first()).toBeVisible();
  await search.press('ArrowDown');
  await expect(match).toBeFocused();
  await match.press('Enter');
  await expect(page.getByText(id, { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2 })).toBeFocused();
  await expect(match.first()).toHaveAttribute('aria-current', 'page');
}

async function follow(page: Page, id: string, name: string, reasons: [string, string]) {
  const filter = page.getByLabel('Filter paths');
  await filter.fill('no such path');
  await expect(results(page).getByRole('link')).toHaveCount(0);
  await filter.fill(id);
  const toggle = results(page).getByText('View path · 2 steps', { exact: true });
  await toggle.press('Enter');
  const path = page.getByRole('list', { name: 'Path to ' + name, exact: true });
  const hops = path.getByRole('listitem');
  await expect(hops).toHaveCount(3);
  await expect(hops.nth(1)).toContainText(reasons[0]);
  await expect(hops.nth(2)).toContainText(reasons[1]);
  return path.getByRole('link', { name, exact: true });
}

export async function inspect(page: Page, step: Step) {
  step('downstream field impact by keyboard');
  await selectNode(page, 'orders/field/note');
  const client = await follow(page, 'orders/client/read', 'orders.read', [
    'May return field',
    'Calls operation',
  ]);
  await client.press('Enter');
  await expect(page.getByText('orders/client/read', { exact: true })).toBeVisible();
  step('upstream client dependencies after refresh');
  await page.getByRole('link', { name: 'Dependencies' }).press('Enter');
  await expect(page).toHaveURL(/direction=upstream/u);
  await page.reload();
  await follow(page, 'orders/field/note', 'orders.note', ['Calls operation', 'May return field']);
  await expect(results(page).getByText('Uses public contract', { exact: true })).toHaveCount(0);
  await page.getByLabel('Filter paths').fill('orders/contract/read');
  await expect(results(page)).toContainText('Uses public contract');
  await page.getByRole('link', { name: 'Affected consumers' }).click();
  await expect(page).toHaveURL(/direction=downstream/u);
  await selectNode(page, 'orders/grant/read');
  await follow(page, 'orders/client/read', 'orders.read', [
    'Checks route access',
    'Calls operation',
  ]);
}

async function permissions(owner: Page, enabled: boolean) {
  await owner.getByRole('link', { name: 'Roles & API access' }).click();
  await owner.getByRole('combobox', { name: 'Role', exact: true }).selectOption('Order readers');
  await owner.getByRole('checkbox', { name: 'View Connections' }).setChecked(enabled);
  owner.once('dialog', (dialog) => void dialog.accept());
  await owner.getByRole('button', { name: 'Save permissions' }).click();
  await expect(owner.getByText('Permissions saved.', { exact: true })).toBeVisible();
}

export async function filtered(owner: Page, reader: Page, step: Step) {
  step('grant restricted graph access to the existing session');
  await permissions(owner, true);
  const [graph] = await Promise.all([
    reader.waitForResponse((response) => new URL(response.url()).pathname === endpoint),
    reader.reload(),
  ]);
  assert.equal(graph.status(), 200);
  const data = await graph.text();
  assert(data.includes('orders/grant/read') && data.includes('orders/client/read'));
  assert.doesNotMatch(
    data,
    /internal_note|orders\/(operation|client|contract|grant)\/(create|update|delete)|Patio table/u,
  );
  await selectNode(reader, 'orders/grant/read');
  await follow(reader, 'orders/client/read', 'orders.read', [
    'Checks route access',
    'Calls operation',
  ]);
  await reader.setViewportSize({ width: 375, height: 780 });
  assert(await reader.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const url = new URL(reader.url());
  url.searchParams.set('node', 'orders/grant/create');
  await reader.goto(url.href);
  await expect(reader.getByText(/Node unavailable/u)).toBeVisible();
  await expect(reader.getByText('orders/grant/create')).toHaveCount(0);
  await expect(results(reader)).toHaveCount(0);
  step('revoke graph access and refresh a private deep link');
  await permissions(owner, false);
  url.searchParams.set('node', 'orders/grant/read');
  await reader.goto(url.href);
  await expect(reader.getByRole('heading', { name: 'Access denied', level: 1 })).toBeVisible();
  await expect(nodes(reader)).toHaveCount(0);
  await expect(results(reader)).toHaveCount(0);
  assert.equal((await reader.request.get(url.origin + endpoint)).status(), 403);
}
