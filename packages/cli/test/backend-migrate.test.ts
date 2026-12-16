import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { runSrijikaCli } from '../src/cli.js';

const run = (...args: string[]) => runSrijikaCli(['backend', 'migrate', ...args]);
afterEach(() => {
  vi.restoreAllMocks();
});

it('shares one offline plan and checks target bindings without starting a service', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'cli-migration-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'src/features/orders'), { recursive: true });
  const field = "id:{type:'uuid',primary:true}";
  await writeFile(
    join(root, 'src/features/orders/orders.resource.ts'),
    "export default {id:'orders',fields:{" + field + '},operations:{}} as const;',
  );
  await mkdir(join(root, 'src/shared/access'), { recursive: true });
  const file = 'src/shared/access/auth.go';
  await writeFile(join(root, file), 'package access\nfunc Identity() {}\n');
  await writeFile(
    join(root, 'srijika.bindings.json'),
    JSON.stringify({
      version: 1,
      targets: { go: { providers: { authenticate: { file, symbol: 'Identity' } } } },
    }),
  );
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const plan = ['plan', root, '--target', 'go'];
  expect(await run(...plan, '--dry-run')).toBe(0);
  expect(log).toHaveBeenLastCalledWith(expect.stringContaining('CREATE TABLE'));
  expect(existsSync(join(root, 'migrations'))).toBe(false);
  await expect(run('plan', root)).rejects.toThrow(/Missing typescript/);
  expect(await run(...plan)).toBe(0);
  const sql = await readFile(join(root, 'migrations/srijika/000001/up.sql'), 'utf8');
  expect(sql).not.toContain('Identity');
  expect(await run(...plan, '--json')).toBe(0);
  expect(log).toHaveBeenLastCalledWith(
    JSON.stringify({ id: null, warnings: [], sql: '' }, null, 2),
  );
  await expect(run('verify', root, '--target', 'python')).rejects.toThrow(/Missing python/);
});

it('rejects ignored migration arguments before connecting to any database', async () => {
  await expect(run('apply', '--target', 'go')).rejects.toThrow(/Unknown option/);
  await expect(run('verify', '--review', 'id')).rejects.toThrow(/Unknown option/);
  await expect(run('plan', '--review', 'id')).rejects.toThrow(/Unknown option/);
  await expect(run('apply', '--review')).rejects.toThrow(/requires a value/);
  await expect(run('inspect', '--dry-run')).rejects.toThrow(/Unknown option/);
  await expect(run('verify', '--target', 'other')).rejects.toThrow(/Choose/);
});
