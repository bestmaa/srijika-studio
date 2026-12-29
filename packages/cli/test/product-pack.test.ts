import { expect, it, vi, onTestFinished } from 'vitest';
import { initializeBackend } from '@srijika/developer-engine';
import { save, temporary } from '../../developer-engine/test/product-packs-fixture.js';
import { runSrijikaCli } from '../src/cli.js';

it('keeps pack review offline and binds apply to the reviewed CLI options', async () => {
  const root = await temporary();
  await initializeBackend(root, 'sqlite');
  await save(root);
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  const run = async (action: string, ...args: string[]) => {
    log.mockClear();
    const code = await runSrijikaCli([
      'pack',
      action,
      'pack.json',
      '--project',
      root,
      '--bindings',
      'builtin',
      '--json',
      ...args,
    ]);
    expect(code).toBe(0);
    const printed = String(log.mock.lastCall?.[0]);
    expect(printed).not.toContain('unexecuted');
    return JSON.parse(printed) as { planId: string; digest: string; applied: boolean };
  };
  const { digest } = await run('inspect');
  const preview = await run('install', '--sha256', digest);
  expect(preview.applied).toBe(false);
  expect((await run('install', '--sha256', digest, '--apply', preview.planId)).applied).toBe(true);
  const removal = await run('remove');
  expect((await run('remove', '--apply', removal.planId)).applied).toBe(true);
}, 30000);
