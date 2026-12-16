import { cp, mkdtemp, realpath, readFile, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished, vi } from 'vitest';
import { planBackendGeneration, rustGenerator } from '@srijika/developer-engine';
import { runSrijikaCli } from '../src/cli.js';

const example = fileURLToPath(new URL('../../../examples/rust-orders/', import.meta.url));
async function project() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'generate-rust-cli-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  for (const file of ['src', 'srijika.bindings.json'])
    await cp(join(example, file), join(root, file), { recursive: true });
  return root;
}
const run = (root: string, ...args: string[]) =>
  runSrijikaCli(['backend', 'generate', root, ...args]);

it('selects a generator independently of the input profile and requires a reviewed Rust plan', async () => {
  const root = await project();
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  const rust = await planBackendGeneration(root, rustGenerator);
  expect(await run(root, '--generator', 'rust', '--json')).toBe(0);
  expect(log).toHaveBeenLastCalledWith(JSON.stringify(rust, null, 2));
  expect(await run(root, '--target', 'rust', '--json')).toBe(0);
  expect(JSON.parse(String(log.mock.lastCall?.[0]))).toMatchObject({
    manifest: { target: 'rust', generator: 'typescript' },
  });
  await expect(run(root, '--generator', 'other')).rejects.toThrow(/generator/);
  await expect(run(root, '--generator', 'rust', '--target', 'go')).rejects.toThrow(/--target rust/);
  await expect(run(root, '--target', 'rust', '--apply', rust.planId)).rejects.toThrow(/stale/i);
  expect(await readdir(root)).not.toContain('.srijika');
  expect(await run(root, '--generator', 'rust', '--target', 'rust', '--apply', rust.planId)).toBe(
    0,
  );
  expect(await readFile(join(root, rust.directory, 'Cargo.toml'), 'utf8')).toContain(
    'name = "srijika-service"',
  );
});

it('reports unsupported constraints and routes before writing any output', async () => {
  const root = await project();
  const source = join(root, 'src/features/orders/orders.resource.ts');
  const before = await readFile(source, 'utf8');
  for (const [from, to, reason] of [
    ["note: { type: 'text',", "note: { type: 'text', unique: true,", /constraints on orders.note/],
    ['internal_note: {', 'internal_note: { required: true,', /required field orders.internal_note/],
  ] as const) {
    await writeFile(source, before.replace(from, to));
    await expect(run(root, '--generator', 'rust')).rejects.toThrow(reason);
  }
  await writeFile(source, before);
  const file = join(root, 'srijika.bindings.json');
  const json = await readFile(file, 'utf8');
  for (const route of [
    { access: 'managed', method: 'GET', operation: 'orders.list', path: '/api/list-orders' },
    { access: 'external', method: 'POST', owner: 'orders', path: '/external' },
  ]) {
    await writeFile(file, json.replace('{', '{"routes":[' + JSON.stringify(route) + '],'));
    await expect(run(root, '--generator', 'rust')).rejects.toThrow(/canonical managed routes/);
  }
  expect(await readdir(root)).not.toContain('.srijika');
});
