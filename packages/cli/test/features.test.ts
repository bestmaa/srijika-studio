import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createServiceWorkspace } from '@srijika/developer-engine';
import { runSrijikaCli } from '../src/cli.js';

it('lists feature sets and installs one reviewed workspace selection', async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'feature-plan-')));
  const root = join(parent, 'shop');
  const print = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(async () => {
    print.mockRestore();
    await rm(parent, { recursive: true, force: true });
  });
  async function output(...args: string[]) {
    print.mockClear();
    expect(await runSrijikaCli(['features', ...args, '--json'])).toBe(0);
    expect(print).toHaveBeenCalledTimes(1);
    return JSON.parse(String(print.mock.lastCall?.[0])) as { planId?: string };
  }
  expect(await output('--list')).toMatchObject({
    sets: { restaurant: ['inventory', 'notifications', 'billing', 'payroll'] },
  });
  await createServiceWorkspace(root, 'sqlite', ['dashboard']);
  const args = ['settings', 'inventory', '--project', root, '--app', 'api', '--ui', 'dashboard'];
  await expect(output('inventory', '--project', root)).rejects.toThrow('--app api');
  const plan = await output(...args, '--dry-run');
  expect(plan).toMatchObject({
    applied: false,
    modules: ['auth', 'roles', 'inventory', 'settings'],
  });
  expect(plan.planId).toMatch(/^[a-f0-9]{64}$/);
  await expect(output(...args, '--dry-run', '--plan-id', plan.planId!)).rejects.toThrow('Choose');
  expect(await output(...args, '--plan-id', plan.planId!)).toMatchObject({ applied: true });
  expect(await runSrijikaCli(['features', ...args])).toBe(0);
  expect(print.mock.calls.flat().join(' ')).toContain(
    'apps/dashboard/app/modules/settings/page.tsx',
  );
  await expect(output('--list', 'billing')).rejects.toThrow('without');
  await expect(output('billing', '--apply')).rejects.toThrow();
}, 30000);
