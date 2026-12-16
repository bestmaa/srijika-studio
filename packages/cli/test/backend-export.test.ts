import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { runSrijikaCli } from '../src/cli.js';

const run = (...args: string[]) => runSrijikaCli(['backend', 'export', ...args]);

it('compares a release to the selected profile and signals incompatible routes on stdout', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'export-cli-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => {
    log.mockRestore();
  });
  const dir = join(root, 'src/features/orders');
  await mkdir(dir, { recursive: true });
  await mkdir(join(root, 'src/shared/access'), { recursive: true });
  const file = 'src/shared/access/auth.py';
  await writeFile(join(root, file), 'def staff(): pass\ndef identify(): pass');
  await writeFile(
    join(root, 'srijika.bindings.json'),
    JSON.stringify({
      version: 1,
      targets: {
        python: {
          policies: { staff: { file, symbol: 'staff' } },
          actions: {},
          providers: { authenticate: { file, symbol: 'identify' } },
        },
      },
    }),
  );
  await writeFile(
    join(dir, 'orders.resource.ts'),
    "export default {id:'orders',fields:{id:{type:'uuid',primary:true}},operations:{list:{policy:'staff'}}};",
  );
  await writeFile(
    join(root, 'srijika.server.ts'),
    "throw new Error('Must not evaluate the server');",
  );
  const previous = (path: string) =>
    writeFile(
      join(root, 'release.json'),
      JSON.stringify({
        version: 1,
        resources: {
          orders: {
            fields: {
              id: { type: 'uuid', nullable: false, writable: false, filter: false, sort: false },
            },
            operations: { list: { method: 'GET', path, policy: 'staff' } },
          },
        },
      }),
    );
  const args = [root, '--target', 'python', '--previous', 'release.json', '--json', '--react'];
  await previous('/api/orders');
  expect(await run(...args)).toBe(0);
  expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toMatchObject({
    breakingChanges: [],
    files: ['contract.json', 'openapi.json', 'client.ts', 'client.mjs', 'client.d.mts', 'hooks.ts'],
  });
  await previous('/legacy/orders');
  expect(await run(...args)).toBe(1);
  expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toMatchObject({
    breakingChanges: [{ resource: 'orders', operations: ['list'], reason: 'Route changed' }],
  });
  await expect(run(root, '--target', 'rust')).rejects.toThrow(/rust/i);
  await writeFile(join(root, 'release.json'), '{"version":1,"resources":{"orders":null}}');
  await expect(run(...args)).rejects.toThrow(/version 1 public contract/);
  expect(log).toHaveBeenCalledTimes(2);
});

it('rejects unknown export targets and malformed comparison options', async () => {
  await expect(run('--target', 'other')).rejects.toThrow(/typescript, rust, go or python/);
  await expect(run('--json=true')).rejects.toThrow(/does not accept/);
  for (const path of ['', '   '])
    await expect(run('--previous', path)).rejects.toThrow(/non-empty contract path/);
  await expect(run('--previous')).rejects.toThrow(/previous/);
});
