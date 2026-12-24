import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { GoalDashboard } from '../../packages/developer-engine/src/goal-dashboard';
import {
  createGoals,
  checkpointGoal,
  goalSnapshot,
} from '../../packages/developer-engine/src/project-goals';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { expect, it, vi } from 'vitest';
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

it.runIf(process.env['SRIJIKA_EXPLORER_BENCHMARK'] === '1')(
  'reconciles the offline activity tab with both pages of the packaged CLI',
  async () => {
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch({ headless: true });
    const home = await mkdtemp(join(tmpdir(), 'activity-sample-'));
    const root = join(home, 'checkout');
    await mkdir(root);
    vi.stubEnv('XDG_STATE_HOME', home);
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
      const { revision } = await goalSnapshot(root);
      await createGoals(
        root,
        Array.from({ length: 11 }, (_, i) => ({
          id: 'sample-' + i,
          title: 'Private task label',
          criteria: ['Private criteria'],
          requires: i ? [] : ['device' as const],
        })),
      );
      await checkpointGoal(root, 'sample-0', { action: 'start', revision });
      const cli = async (...args: string[]) =>
        JSON.parse(
          (
            await promisify(execFile)(process.execPath, [
              binary,
              'goals',
              'dashboard',
              '--project',
              root,
              '--storage',
              '--json',
              ...args,
            ])
          ).stdout,
        ) as GoalDashboard;
      const first = await cli();
      const second = await cli(
        '--offset',
        String(first.nextOffset),
        '--page-revision',
        first.pageRevision,
      );
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      page.setDefaultTimeout(12000);
      const problems: string[] = [];
      page.on('pageerror', (e) => problems.push(e.message));
      await page.route('**/*', (route) => {
        if (route.request().url().startsWith(url)) return route.continue();
        problems.push('External request');
        return route.abort();
      });
      const next = () => page.waitForResponse((r) => r.url().startsWith(url + 'dashboard?'));
      const response = next();
      await page.goto(url + '?tab=activity');
      expect(await (await response).json()).toEqual(first);
      await page.locator('summary').first().press('Enter');
      expect(await page.locator('details[open]').textContent()).toContain('DeviceBlocked');
      expect(await page.locator('details[open]').textContent()).toContain('Usage unavailable');
      expect(await page.locator('#dashboard').textContent()).not.toMatch(
        /Private task|Private criteria|sample-0/,
      );
      expect(await page.locator('[data-total=goals]').textContent()).toBe('11');
      expect(await page.locator('[data-total=verified]').textContent()).toBe('0');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      const result = next();
      const advance = page.getByRole('button', { name: 'Next', exact: true });
      await advance.press('Enter');
      expect(await (await result).json()).toEqual(second);
      await page.locator('summary').first().waitFor();
      expect(await page.locator('.task-name strong').textContent()).toBe('Task 11');
      await page.getByRole('button', { name: 'Previous', exact: true }).click();
      await advance.waitFor();
      await checkpointGoal(root, 'sample-1', { action: 'start', revision });
      await advance.click();
      await page.getByText('Activity unavailable').waitFor();
      expect(await page.locator('summary').count()).toBe(0);
      await page.locator('#reload').click();
      await page.locator('summary').first().waitFor();
      expect(await page.locator('summary').count()).toBe(10);
      await page.locator('#architecture').click();
      await page.getByText('Graph unavailable.', { exact: false }).waitFor();
      await page.locator('#tasks').click();
      await page.locator('summary').first().waitFor();
      expect(problems).toEqual([]);
    } finally {
      child.kill();
      vi.unstubAllEnvs();
      await browser.close();
      await rm(home, { force: true, recursive: true });
    }
  },
  60000,
);
