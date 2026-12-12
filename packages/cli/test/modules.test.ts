import { createServiceWorkspace, initializeBackend } from '@srijika/developer-engine';
import { mkdtemp, realpath, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { it, expect, vi } from 'vitest';
import { runSrijikaCli } from '../src/cli.js';

it('previews and applies a module to an explicit dashboard or standalone API', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sj-add-')));
  try {
    const workspace = join(root, 'workspace');
    await createServiceWorkspace(workspace, 'sqlite', ['dashboard']);
    const command = ['add', 'auth', '--project', relative(process.cwd(), workspace), '--json'];
    await expect(runSrijikaCli(command)).rejects.toThrow(/explicitly/);
    const preview = [...command, '--app', 'api', '--ui', 'dashboard'];
    expect(await runSrijikaCli([...preview, '--dry-run'])).toBe(0);
    const plan = JSON.parse(String(log.mock.lastCall?.[0])) as {
      planId: string;
      migration: { directory: string; command: string };
    };
    expect(plan.migration).toMatchObject({
      directory: join(workspace, 'apps/api'),
      command: 'srijika backend setup .',
    });
    const ui = join(workspace, 'apps/dashboard/app/modules/auth/page.tsx');
    await expect(readFile(ui)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await runSrijikaCli([...preview, '--plan-id', plan.planId])).toBe(0);
    expect(await readFile(ui, 'utf8')).toContain('Sign in');
    const nested = join(workspace, 'apps/api');
    expect(await runSrijikaCli(['add', 'auth', '--project', nested, '--app', 'api'])).toBe(0);
    expect(log.mock.lastCall?.[0]).toContain('From ' + nested + ' run srijika backend setup .');
    await initializeBackend(root, 'sqlite');
    expect(await runSrijikaCli(['add', 'auth', '--project', root])).toBe(0);
    expect(log.mock.lastCall?.[0]).toContain('From ' + root + ' run srijika backend setup .');
  } finally {
    log.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
