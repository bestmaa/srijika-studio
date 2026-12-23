import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { BackendAnalysisIndex } from '../src/backend/analysis-index.js';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import { compileBackend, inspectBackend } from '../src/backend/compiler.js';

async function project(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'backend-rules-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    const file = join(root, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  }
  return root;
}
const policy = 'srijika.rules.json';
const rules = (maxMeaningfulLines: number) => JSON.stringify({ version: 1, maxMeaningfulLines });
const ts = 'export {};\n'.repeat(30);
const inputs: Record<'typescript' | 'go' | 'rust' | 'python', Record<string, string>> = {
  typescript: { 'src/lib.ts': ts },
  go: {
    'go.mod': 'module example.org/app\n',
    'main.go': 'package main\n' + 'const _ = 1\n'.repeat(29),
  },
  rust: {
    'Cargo.toml': '[package]\nname="app"\nversion="0.1.0"\n',
    'src/lib.rs': 'const _: i32 = 1;\n'.repeat(30),
  },
  python: { 'src/lib.py': 'value = 1\n'.repeat(30) },
};
it.each(['typescript', 'go', 'rust', 'python'] as const)(
  'checks the first excess %s line with the package policy',
  async (target) => {
    const root = await project(inputs[target]);
    const check = async () => (await inspectBackendArchitecture(root, target)).diagnostics;
    expect(await check()).toMatchObject([{ code: 'backend/line-limit', line: 29 }]);
    await writeFile(join(root, policy), rules(30));
    expect(await check()).toEqual([]);
    await writeFile(join(root, policy), rules(4));
    expect(await check()).toMatchObject([
      {
        code: 'backend/line-limit',
        line: 5,
        message: 'Extract a private part or field group. This file exceeds 4 meaningful lines.',
      },
    ]);
  },
);

it('invalidates managed checks after a limit is changed or removed', async () => {
  const root = await project({ 'src/features/orders/price.ts': ts, [policy]: rules(30) });
  const index = new BackendAnalysisIndex();
  const check = async () => (await inspectBackend(root, 'typescript', index)).diagnostics;
  expect(await check()).toEqual([]);
  expect(await check()).toEqual([]);
  expect(index.stats?.reused).toBe(1);
  await writeFile(join(root, policy), rules(29));
  expect(await check()).toMatchObject([{ code: 'backend/line-limit', line: 30 }]);
  expect(index.stats?.reason).toBe('configuration');
  await rm(join(root, policy));
  expect(await check()).toMatchObject([{ code: 'backend/line-limit', line: 29 }]);
});

it('counts native declaration lines beyond the default budget', async () => {
  const fields = Array.from({ length: 40 }, (_, i) => '"field_' + i + '":{"type":"text"}');
  const source =
    'package orders\nconst Orders = \x60{"id":"orders","fields":{"id":{"type":"uuid","primary":true},\n' +
    fields.join(',\n') +
    '\n},"operations":{"read":{"policy":"staff"}}}\x60\n';
  const root = await project({
    'src/features/orders/orders.resource.go': source,
    [policy]: rules(40),
  });
  const check = async () => (await inspectBackend(root)).diagnostics;
  expect(await check()).toMatchObject([{ code: 'backend/line-limit', line: 41 }]);
  await writeFile(join(root, policy), rules(43));
  expect(await check()).toEqual([]);
});

it('rejects invalid limits in programmatic and indexed checks', () => {
  const index = new BackendAnalysisIndex();
  for (const maxMeaningfulLines of [-1, 0, 1.4, NaN, Infinity, 262145]) {
    for (const state of [undefined, index])
      expect(() => compileBackend([], { maxMeaningfulLines }, undefined, state)).toThrow(
        'maxMeaningfulLines',
      );
  }
});

it('rejects a broken, misspelled or unsafe policy', async () => {
  const root = await project(inputs.typescript);
  const file = join(root, policy);
  for (const source of [
    '{',
    'null',
    '{}',
    '{"version":2,"maxMeaningfulLines":8}',
    '{"version":1,"maxLines":88}',
    rules(-1),
    rules(0),
    rules(1.5),
    rules(262145),
  ]) {
    await writeFile(file, source);
    await expect(inspectBackendArchitecture(root, 'typescript')).rejects.toThrow(policy);
  }
  await rm(file);
  await symlink(root, file, 'junction');
  await expect(inspectBackendArchitecture(root, 'typescript')).rejects.toThrow('symbolic link');
});
