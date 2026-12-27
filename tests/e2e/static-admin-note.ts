import assert from 'node:assert/strict';
import { expect, type Page } from '@playwright/test';

export async function notePreview(page: Page, url: string, step: (name: string) => void) {
  step('opt-in note preview and rollback on denial');
  const note = page.getByLabel('Note', { exact: true });
  const preview = page.getByRole('checkbox', { name: 'Preview note while saving' });
  const save = page.getByRole('button', { name: 'Save changes' });
  const status = page.getByRole('status');
  const alert = page.getByRole('alert');
  await expect(preview).not.toBeChecked();
  await preview.check();
  await note.fill('Temporary edit');
  const endpoint = url.replace('/ops/desk/resources/', '/api/');
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    endpoint,
    async (route) => {
      assert.equal(route.request().method(), 'PATCH');
      await gate;
      await route.fulfill({ status: 403, json: { error: 'Note update denied.' } });
    },
    { times: 1 },
  );
  await save.click();
  await expect(status).toContainText('Saving note…');
  await expect(status).toContainText('Temporary edit');
  await expect(save).toBeDisabled();
  await expect(note).toBeDisabled();
  await expect(preview).toBeDisabled();
  await expect(page.locator('main form :is(input, select, textarea, button):enabled')).toHaveCount(
    0,
  );
  release();
  await expect(alert).toContainText('Note update denied.');
  await expect(status).toContainText('Last confirmed note');
  await expect(status).toContainText('Window table');
  await expect(note).toBeEnabled();
  await expect(preview).toBeEnabled();
  await expect(note).toHaveValue('Temporary edit');
  await expect(save).toBeEnabled();

  step('rollback on a connection error');
  await note.fill('Retry draft');
  await page.route(endpoint, (route) => route.abort(), { times: 1 });
  await save.click();
  await expect(alert).not.toBeEmpty();
  await expect(status).toContainText('Window table');
  await expect(save).toBeEnabled();
  await expect(note).toBeEnabled();
  await expect(note).toHaveValue('Retry draft');
  await expect(page).toHaveURL(url);

  step('late note response cannot replace another page');
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    endpoint,
    async (route) => {
      await delayed;
      await route.fulfill({ status: 200, json: { data: { note: 'Temporary edit' } } });
    },
    { times: 1 },
  );
  await save.click();
  await expect(status).toContainText('Saving note…');
  await page.getByRole('link', { name: 'Overview' }).click();
  const heading = page.getByRole('heading', { name: 'Resources', level: 1 });
  await expect(heading).toBeVisible();
  const response = page.waitForResponse(endpoint);
  release();
  await (await response).finished();
  await expect(heading).toBeVisible();
  await page.goto(url);
  await expect(note).toHaveValue('Window table');
  await preview.check();
}
