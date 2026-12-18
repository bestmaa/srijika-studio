import { cp, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished, vi } from 'vitest';
import { goGenerator, goPostgresGenerator, planBackendGeneration } from '@srijika/developer-engine';
import { runSrijikaCli } from '../src/cli.js';

const example = fileURLToPath(new URL('../../../examples/go-orders/', import.meta.url));
async function project(generator = 'go') {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'go-service-cli-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await Promise.all(
    ['src', 'go.mod', 'srijika.bindings.json'].map((file) =>
      cp(
        join(generator === 'go' ? example : join(example, '../go-postgres'), file),
        join(root, file),
        { recursive: true },
      ),
    ),
  );
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  const run = (...args: string[]) =>
    runSrijikaCli(['backend', 'generate', root, '--generator', generator, ...args]);
  return { root, log, run };
}

const planOptions = process.platform === 'win32' ? { timeout: 15_000 } : {};

it('binds the reviewed module path to the offline Go plan', planOptions, async () => {
  const { root, run, log } = await project();
  const first = await planBackendGeneration(root, goGenerator);
  vi.stubEnv('PATH', '');
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  expect(await run('--dry-run', '--json')).toBe(0);
  expect(log).toHaveBeenLastCalledWith(JSON.stringify(first, null, 2));
  await expect(run('--target', 'typescript')).rejects.toThrow(/--target go/);
  await writeFile(join(root, 'go.mod'), 'module example.org/retail/v2\n\ngo 1.23.1\n');
  await expect(run('--apply', first.planId)).rejects.toThrow(/stale/i);
  expect(await readdir(root)).not.toContain('.srijika');
  const next = await planBackendGeneration(root, goGenerator);
  expect(await run('--target', 'go', '--apply', next.planId)).toBe(0);
  const output = join(root, next.directory);
  const manifest = await readFile(join(output, 'go.mod'), 'utf8');
  expect(manifest).toContain('go 1.23.1');
  expect(manifest).toContain('require example.org/retail/v2 v2.0.0');
  expect(manifest).toContain('replace example.org/retail/v2 => ../../../..');
  expect(await readFile(join(output, 'bindings.go'), 'utf8')).toContain(
    'example.org/retail/v2/src/shared/access',
  );
});

it('rejects missing, reserved and inaccessible Go modules before any write', async () => {
  const { root, run } = await project();
  const mod = join(root, 'go.mod');
  await rm(mod);
  await expect(run()).rejects.toThrow(/go\.mod/);
  await writeFile(mod, 'module srijika.local/service\n');
  await expect(run()).rejects.toThrow(/distinct/);
  await writeFile(mod, 'module example.org/team/internal/orders\n');
  await expect(run()).rejects.toThrow(/internal module/);
  expect(await readdir(root)).not.toContain('.srijika');
});

it('refuses to drop unsupported aliases or storage constraints', async () => {
  const { root, run } = await project();
  const config = join(root, 'srijika.bindings.json');
  const original = await readFile(config, 'utf8');
  const alias = {
    access: 'managed',
    operation: 'orders.read',
    method: 'GET',
    path: '/api/tickets/:id',
  };
  await writeFile(
    config,
    original.replace('"version": 1', '"version": 1, "routes": ' + JSON.stringify([alias])),
  );
  await expect(run()).rejects.toThrow(/canonical managed routes/);
  await writeFile(config, original);
  const resource = join(root, 'src/features/orders/orders.resource.ts');
  await writeFile(
    resource,
    (await readFile(resource, 'utf8')).replace('sort: true', 'sort: true, unique: true'),
  );
  await expect(run()).rejects.toThrow(/constraints on orders.note/);
  expect(await readdir(root)).not.toContain('.srijika');
});

it('keeps the PostgreSQL host opt-in and applies only a matching Go plan', async () => {
  const { root, run } = await project('go-postgres');
  const first = await planBackendGeneration(root, goPostgresGenerator);
  await expect(run('--target', 'rust')).rejects.toThrow(/--target go/);
  await expect(planBackendGeneration(root, goGenerator)).rejects.toThrow(
    /canonical managed routes/,
  );
  expect(await readdir(root)).not.toContain('.srijika');
  expect(await run('--target', 'go', '--apply', first.planId)).toBe(0);
  const output = join(root, first.directory);
  expect(await readFile(join(output, 'bindings.go'), 'utf8')).toContain(
    'operations.Bind[model.Row_orders, model.Action_orders_cancel]',
  );
  expect(await readdir(join(output, '..'))).toEqual(['go-postgres']);
});
