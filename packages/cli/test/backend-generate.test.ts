import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { planBackendGeneration } from '@srijika/developer-engine';
import { runSrijikaCli } from '../src/cli.js';

const run = (...args: string[]) => runSrijikaCli(['backend', 'generate', ...args]);
const orders =
  "export default { id: 'orders', fields: { id: { type: 'uuid', primary: true } }, operations: { list: { policy: 'staff' } } } as const;";

async function project() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'cli-generate-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'src/features/orders'), { recursive: true });
  const source = join(root, 'src/features/orders/orders.resource.ts');
  await writeFile(source, orders);
  await writeFile(
    join(root, 'srijika.server.ts'),
    "throw new Error('Unexpected service startup');",
  );
  return { root, source };
}

afterEach(() => {
  vi.restoreAllMocks();
});

it('previews by default, applies only the reviewed plan and refuses local edits', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const { root, source } = await project();
  const plan = await planBackendGeneration(root);
  expect(await run(root)).toBe(0);
  expect(log).toHaveBeenCalledWith(expect.stringContaining('--apply ' + plan.planId));
  expect(await run('--json', '--dry-run', root, '--target', 'typescript')).toBe(0);
  expect(log).toHaveBeenLastCalledWith(JSON.stringify(plan, null, 2));
  expect(await readdir(root)).not.toContain('.srijika');
  await writeFile(source, orders.replace('staff', 'owner'));
  await expect(run(root, '--apply', plan.planId)).rejects.toThrow(/stale/i);
  await writeFile(source, orders);
  expect(await run(root, '--apply', plan.planId, '--json')).toBe(0);
  expect(log).toHaveBeenLastCalledWith(JSON.stringify(plan, null, 2));
  const output = join(root, plan.directory, 'orders.ts');
  expect(await readFile(output, 'utf8')).toContain('StoredRow');
  await writeFile(output, 'local edits');
  expect(await run(root, '--json')).toBe(1);
  expect(log).toHaveBeenLastCalledWith(expect.stringContaining('"kind": "conflict"'));
  expect(await run(root)).toBe(1);
  expect(error).toHaveBeenLastCalledWith(expect.stringContaining('conflicts'));
  await expect(run(root, '--apply', plan.planId)).rejects.toThrow(/conflict/i);
  expect(await readFile(output, 'utf8')).toBe('local edits');
});

it('rejects unsafe combinations, missing bindings and invalid IDs without creating output', async () => {
  const { root } = await project();
  await expect(run(root, '--target', 'rust')).rejects.toThrow(/Missing rust/);
  await expect(run(root, '--apply', 'xyz')).rejects.toThrow(/plan ID/);
  await expect(run(root, '--apply')).rejects.toThrow(/requires a value/);
  await expect(run(root, '--apply', 'a'.repeat(64), '--dry-run')).rejects.toThrow(/dry-run/);
  await expect(run(root, '--output', 'src')).rejects.toThrow(/Unknown option/);
  await expect(run(root, 'another')).rejects.toThrow(/one API directory/);
  expect(await readdir(root)).not.toContain('.srijika');
});
