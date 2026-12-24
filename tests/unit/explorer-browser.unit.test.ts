import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { expect, it } from 'vitest';
import { createExplorerFixture } from '../fixtures/explorer';
import type { ExplorerGraph } from '../../packages/cli/src/explorer/server';

if (process.env['SRIJIKA_EXPLORER_EXAMPLE'] === '1') {
  it('prepares a temporary example on request', async () => {
    const example = await mkdtemp(join(tmpdir(), 'workspace-sample-'));
    await createExplorerFixture(example);
    console.log('Example workspace', example);
  });
}

it.runIf(process.env['SRIJIKA_EXPLORER_BENCHMARK'] === '1')(
  'follows the qualified orders field through the packaged command without remote requests',
  async () => {
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch({ headless: true });
    const root = await mkdtemp(join(tmpdir(), 'explorer-view-'));
    const binary = join(process.cwd(), 'packages/cli/dist/cli.mjs');
    const child = spawn(process.execPath, [binary, 'workspace', 'view', root, '--json'], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    try {
      const lines = createInterface({ input: child.stdout });
      const [line] = (await once(lines, 'line', { signal: AbortSignal.timeout(15000) })) as [
        string,
      ];
      const { url } = JSON.parse(line) as { url: string };
      lines.close();
      await createExplorerFixture(root, 1200);
      const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
      page.setDefaultTimeout(12000);
      const session = await page.context().newCDPSession(page);
      const heap = async () => (await session.send('Runtime.getHeapUsage')).usedSize;
      const before = await heap();
      const faults: string[] = [];
      page.on('pageerror', (e) => faults.push(e.message));
      await page.route('**/*', (r) => {
        if (r.request().url().startsWith(url)) return r.continue();
        faults.push('External request');
        return r.abort();
      });
      const next = () => page.waitForResponse((r) => r.url().startsWith(url + 'graph?'));
      const first = next();
      const start = performance.now();
      await page.goto(url + '?node=orders%3A%3Aorders%2Ffield%2Fnote');
      await page.locator('#heading h1').waitFor();
      const initialMs = Math.round(performance.now() - start);
      const raw = await (await first).text();
      const full = JSON.parse(raw) as ExplorerGraph;
      expect(full.rows.length).toBeGreaterThanOrEqual(1200);
      expect(raw).not.toMatch(/Private\.ts|internal_code/);
      expect(await page.locator('#heading .crumb').textContent()).toContain('orders/field/note');
      expect(await page.locator('#canvas').textContent()).toContain('inventory');
      await page.locator('.entry').last().press('ArrowDown');
      expect(
        await page
          .locator('.entry')
          .nth(60)
          .evaluate((el) => document.activeElement === el),
      ).toBe(true);
      await page.keyboard.press('/');
      await page.keyboard.type('note');
      await page.selectOption('#kind', 'field');
      expect(await page.locator('.entry').count()).toBe(2);
      await page.selectOption('#app', 'orders');
      await page.focus('#find');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await page.locator('#traces [value="tests"]').press('Enter');
      expect(await page.locator('.lineage p').textContent()).toBe(
        'note → list → GET /api/orders → GET /orders/api/orders → load.ts → index.ts → client exports → Orders.ts → Orders.test.ts',
      );
      expect(await page.locator('#paths button.line').count()).toBe(1);
      await page.locator('#modes [value="out"]').click();
      expect(await page.locator('#canvas .in').count()).toBe(0);
      await page.locator('#modes [value="both"]').click();
      await page.locator('#traces [value="unknown"]').click();
      expect(await page.locator('#paths').textContent()).toContain('Unknown external consumers');
      await page.locator('#traces [value="tests"]').click();
      await writeFile(join(root, 'apps/store/src/Item1199.ts'), 'export const value=4;');
      const result = await page.locator('.entry').elementHandle();
      const patch = next();
      const changed = performance.now();
      await page.locator('#reload').click();
      await page.waitForFunction(
        () => !document.querySelector<HTMLButtonElement>('#reload')?.disabled,
      );
      const refreshMs = Math.round(performance.now() - changed);
      const body = await (await patch).text();
      const delta = JSON.parse(body) as ExplorerGraph;
      expect(delta.base).toBe(full.revision);
      expect(delta.rows.length).toBeGreaterThan(0);
      expect(delta.rows.length).toBeLessThan(6);
      expect(await page.locator('.lineage p').textContent()).toContain('Orders.test.ts');
      expect(await result.evaluate((el) => el.isConnected)).toBe(true);
      const after = await heap();
      for (const [width, height] of [
        [1440, 960],
        [390, 844],
      ] as const) {
        await page.setViewportSize({ width, height });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
      }
      await page.locator('#paths button.line').click();
      expect(await page.locator('#heading h1').textContent()).toBe('Orders.test.ts');
      await page.locator('.back').click();
      expect(await page.locator('#heading h1').textContent()).toBe('note');
      await writeFile(join(root, 'apps/store/src/Orders.test.ts'), "import './Archive.test.js';");
      await page.locator('#reload').click();
      await page.waitForFunction(
        () => !document.querySelector<HTMLButtonElement>('#reload')?.disabled,
      );
      expect(await page.locator('#paths button.line').count()).toBe(0);
      await page.goto(url + '?node=removed');
      await page.locator('#heading h1').waitFor();
      expect(await page.locator('#notice').textContent()).toContain('Selection unavailable');
      expect(await page.locator('.source-controls').count()).toBe(0);
      await writeFile(join(root, 'srijika.workspace.json'), '{');
      await page.locator('#reload').click();
      await page.waitForFunction(
        () => document.getElementById('version')?.textContent === 'Unavailable',
      );
      expect(await page.locator('.entry,.source-controls').count()).toBe(0);
      expect(faults).toEqual([]);
      console.log(
        JSON.stringify({
          nodes: full.rows.length,
          initialMs,
          refreshMs,
          changed: delta.rows.length,
          initialBytes: Buffer.byteLength(raw),
          patchBytes: Buffer.byteLength(body),
          before,
          after,
        }),
      );
    } finally {
      child.kill();
      await browser.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  90000,
);
