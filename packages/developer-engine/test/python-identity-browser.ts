import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from 'playwright';
import ts from 'typescript';
import { srijikaMark } from '../src/brand.js';

// Serve the existing static admin sources on the same origin. All API requests use real HTTP.
async function adminAssets() {
  const directory = fileURLToPath(new URL('../../cli/src/static-admin', import.meta.url));
  const files = new Map<string, string>();
  for (const name of await readdir(directory)) {
    if (!name.endsWith('.ts')) continue;
    const source = await readFile(join(directory, name), 'utf8');
    const options = { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 };
    files.set(
      '/admin/' + name.replace(/\.ts$/, '.js'),
      ts.transpileModule(source, { compilerOptions: options }).outputText,
    );
  }
  return files;
}

export async function openAdmin(page: Page, origin: string, root: string) {
  const assets = await adminAssets();
  page.setDefaultTimeout(5000);
  await page.route(origin + '/developer-engine/src/brand.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: 'export const srijikaMark = ' + JSON.stringify(srijikaMark),
    }),
  );
  await page.route(origin + '/admin**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/admin' || path === '/admin/team-access')
      return route.fulfill({
        contentType: 'text/html',
        body: '<div id="app" data-mount="/admin"></div><script type="module" src="/admin/main.js"></script>',
      });
    if (path === '/admin/admin.json')
      return route.fulfill({ json: { mount: '/admin', version: 1, brand: 'Srijika Studio' } });
    const source = assets.get(path);
    return source ? route.fulfill({ contentType: 'text/javascript', body: source }) : route.abort();
  });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const password = randomUUID();
  await page.goto(origin + '/admin');
  await field('Installation code').waitFor();
  await field('Installation code').fill(
    (await readFile(join(root, '.srijika/owner-setup.txt'), 'utf8')).trim(),
  );
  await field('Username').fill('studio.owner');
  await field('New password').fill(password);
  await click('Create owner');
  await click('Continue to sign in');
  await field('Username').fill('studio.owner');
  await field('Password').fill(password);
  await click('Sign in');
  await page.getByRole('heading', { name: 'Resources', exact: true }).waitFor();
}
