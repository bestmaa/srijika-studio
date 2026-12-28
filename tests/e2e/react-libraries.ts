import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

const directory = 'examples/react-libraries';
const cli = 'packages/cli/dist/cli.mjs';
for (const args of [
  ['check', directory, '--all'],
  ['library', 'types', directory],
]) {
  execFileSync(process.execPath, [cli, ...args], { stdio: 'inherit' });
}

const dist = resolve(directory, 'dist');
const assets = new Set(await readdir(resolve(dist, 'assets')));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://venue.test') return route.abort();
    if (url.pathname === '/') return route.fulfill({ path: resolve(dist, 'index.html') });
    const asset = url.pathname.slice('/assets/'.length);
    if (url.pathname.startsWith('/assets/') && assets.has(asset))
      return route.fulfill({ path: resolve(dist, 'assets', asset) });
    return route.abort();
  });
  await page.addInitScript(() => {
    const remove = window.removeEventListener.bind(window);
    Object.defineProperty(window, 'removeEventListener', {
      value(
        type: string,
        handler: EventListenerOrEventListenerObject,
        options?: boolean | EventListenerOptions,
      ) {
        if (type === 'venue-reset') document.documentElement.dataset['disposed'] = 'yes';
        remove(type, handler, options);
      },
    });
  });
  await page.goto('http://venue.test/');
  const toggle = page.getByRole('button', { name: 'Upper floor' });
  await expect(toggle).toHaveAttribute('data-ready', 'true');
  await expect(toggle.locator('svg')).toHaveCount(1);
  await expect(page.locator('output')).toHaveText('Gallery · Floor 1');
  await toggle.click();
  await expect(page.locator('output')).toHaveText('Gallery · Floor 2');
  await page.evaluate(() => window.dispatchEvent(new Event('venue-reset')));
  await expect(page.locator('output')).toHaveText('Gallery · Floor 1');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect(page.locator('html')).toHaveAttribute('data-disposed', 'yes');
  await expect(page.locator('output')).toHaveCount(0);
  assert.deepEqual(errors, []);
  console.log('React library callbacks, ref, method, reset and listener removal passed.');
} finally {
  await browser.close();
}
