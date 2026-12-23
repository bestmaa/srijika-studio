import { cp, mkdtemp, realpath, readFile, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished, vi } from 'vitest';
import {
  planBackendGeneration,
  rustGenerator,
  rustPostgresGenerator,
} from '@srijika/developer-engine';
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

const planOptions = process.platform === 'win32' ? { timeout: 15_000 } : {};

it('reviews the Rust generator plan separately from the input profile', planOptions, async () => {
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
  const slash = {
    access: 'managed',
    method: 'GET',
    operation: 'orders.list',
    path: '/api/list-orders/',
    preserveTrailingSlash: true,
  };
  await writeFile(file, json.replace('{', '{"routes":[' + JSON.stringify(slash) + '],'));
  await expect(run(root, '--generator', 'rust-postgres')).rejects.toThrow(/trailing slash aliases/);
  expect(await readdir(root)).not.toContain('.srijika');
});

it('keeps PostgreSQL generation separate from memory and preserves handwritten actions', async () => {
  const root = await project();
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  const source = join(root, 'src/features/orders/orders.resource.ts');
  const file = join(root, 'src/features/orders/operations/cancel/mod.rs');
  const before = await readFile(file, 'utf8');
  await writeFile(
    source,
    (await readFile(source, 'utf8')).replace(
      "note: { type: 'text',",
      "note: { type: 'text', unique: true,",
    ),
  );
  const plan = await planBackendGeneration(root, rustPostgresGenerator);
  const generate = (...args: string[]) => run(root, '--generator', 'rust-postgres', ...args);
  expect(await generate('--json')).toBe(0);
  expect(log).toHaveBeenLastCalledWith(JSON.stringify(plan, null, 2));
  expect(await readdir(root)).not.toContain('.srijika');
  await expect(generate('--target', 'go')).rejects.toThrow(/--target rust/);
  await expect(run(root, '--generator', 'rust')).rejects.toThrow(/constraints/);
  expect(await generate('--apply', plan.planId)).toBe(0);
  const output = join(root, plan.directory);
  expect(await readFile(join(output, 'models.rs'), 'utf8')).toContain('pub struct Action_cancel');
  expect(await readFile(join(output, 'mod.rs'), 'utf8')).toContain(
    '::cancel(db, call, row, input).await?',
  );
  expect(await readFile(join(output, 'resources.json'), 'utf8')).toContain('"unique": true');
  expect(await readFile(file, 'utf8')).toBe(before);
  expect(
    (await planBackendGeneration(root, rustPostgresGenerator)).changes.every(
      (c) => c.kind === 'unchanged',
    ),
  ).toBe(true);
});
