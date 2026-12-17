import { cp, mkdtemp, realpath, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished, vi } from 'vitest';
import { planBackendGeneration, pythonGenerator } from '@srijika/developer-engine';
import { runSrijikaCli } from '../src/cli.js';

it('previews and applies an explicit Python generator without changing target defaults', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'cli-python-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  const fixture = fileURLToPath(new URL('../../../examples/python-orders/', import.meta.url));
  for (const file of ['src', 'srijika.bindings.json'])
    await cp(join(fixture, file), join(root, file), { recursive: true });
  const run = (...args: string[]) =>
    runSrijikaCli(['backend', 'generate', root, '--generator', 'python', '--json', ...args]);
  await expect(run('--target', 'rust')).rejects.toThrow(/--target python/);
  const plan = await planBackendGeneration(root, pythonGenerator);
  expect(await run('--dry-run')).toBe(0);
  expect(JSON.parse(String(log.mock.lastCall?.[0]))).toEqual(plan);
  expect(await run('--apply', plan.planId)).toBe(0);
  const file = join(root, plan.directory, 'srijika_service/contracts.py');
  expect(await readFile(file, 'utf8')).toContain('Row_orders');
  expect(
    (await planBackendGeneration(root, pythonGenerator)).changes.every(
      (c) => c.kind === 'unchanged',
    ),
  ).toBe(true);
}, 30000);
