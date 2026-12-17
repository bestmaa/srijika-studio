import { chromium, expect as browserExpect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { it } from 'vitest';
import { localIdentity, withPythonIdentity } from './python-identity.js';
import { openAdmin } from './python-identity-browser.js';

const enabled =
  process.env['SRIJIKA_TEST_PYTHON_BROWSER'] === '1' && process.env['SRIJIKA_TEST_PYTHON'];

it.runIf(enabled && process.platform !== 'win32')(
  'edits and revokes route and graph grants from the existing static admin with a live Python session',
  async () => {
    const project = await localIdentity();
    await withPythonIdentity(
      project,
      project.root,
      undefined,
      async ({ origin }) => {
        const browser = await chromium.launch();
        const owner = await browser.newPage();
        const staff = await browser.newContext();
        try {
          await openAdmin(owner, origin, project.root);
          const button = (name: string) => owner.getByRole('button', { name, exact: true });
          const link = (name: string) => owner.getByRole('link', { name, exact: true });
          const field = (name: string) => owner.getByLabel(name, { exact: true });
          const check = (name: string) => owner.getByRole('checkbox', { name, exact: true });
          const username = 'case.reader';
          const password = randomUUID();
          await link('Team access').click();
          await field('Username').fill(username);
          await field('Initial password').fill(password);
          await button('Add account').click();
          await browserExpect(button('Manage ' + username)).toBeVisible();
          await link('Roles & API access').click();
          await field('Role name').fill('Readers');
          for (const code of ['GET /api/orders', 'Open admin panel', 'View Connections'])
            await check(code).check();
          await button('Create role').click();
          await browserExpect(button('Save permissions')).toBeVisible();
          await link('Members').click();
          await button('Manage ' + username).click();
          await field('Readers').check();
          await button('Save roles').click();
          await browserExpect(
            owner.getByText('Roles saved for ' + username + ' in global.', { exact: true }),
          ).toBeVisible();
          const login = await staff.request.post(origin + '/api/_modules/auth/sign-in', {
            data: { username, password },
          });
          browserExpect(login.status()).toBe(200);
          const status = async (path: string) => (await staff.request.get(origin + path)).status();
          browserExpect(await status('/api/orders')).toBe(200);
          browserExpect(await status('/api/_admin/graph')).toBe(200);
          browserExpect(await status('/api/_modules/auth/list')).toBe(403);
          await link('Roles & API access').click();
          await owner.getByRole('combobox', { name: 'Role', exact: true }).selectOption('Readers');
          for (const code of ['GET /api/orders', 'View Connections', 'Open admin panel'])
            await check(code).uncheck();
          owner.once('dialog', (dialog) => void dialog.accept());
          await button('Save permissions').click();
          await browserExpect(owner.getByText('Permissions saved.', { exact: true })).toBeVisible();
          for (const path of ['/api/orders', '/api/_admin/graph', '/api/_admin/capabilities'])
            browserExpect(await status(path)).toBe(403);
        } finally {
          await browser.close();
        }
      },
      true,
    );
  },
  60000,
);
