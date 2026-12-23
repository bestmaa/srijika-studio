import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished, vi } from 'vitest';
import { runSrijikaCli } from '../src/cli.js';

async function fixture(target = 'typescript', ...options: string[]) {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'strict-workspace-')));
  onTestFinished(() => rm(parent, { recursive: true, force: true }));
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  const root = join(parent, 'project');
  const args = options.length ? options : ['--mode', 'architecture-only'];
  expect(
    await runSrijikaCli([
      'backend',
      'workspace',
      'create',
      root,
      '--target',
      target,
      ...args,
      '--strict',
    ]),
  ).toBe(0);
  const run = async (...flags: string[]) => {
    const code = await runSrijikaCli(['workspace', 'check', root, '--strict', '--json', ...flags]);
    const report = JSON.parse(String(log.mock.lastCall?.[0])) as {
      passed: boolean;
      layers: { layer: string; status: string; details: string[] }[];
    };
    expect(code).toBe(report.passed ? 0 : 1);
    return Object.fromEntries(report.layers.map((check) => [check.layer, check]));
  };
  return {
    root,
    parent,
    run,
    set: (name: string, source: string) => writeFile(join(root, 'apps/api', name), source),
  };
}

it('runs architecture and compiler checks independently, including meaningful line limits', async () => {
  const { root, run, set } = await fixture();
  expect(JSON.parse(await readFile(join(root, 'srijika.backend.json'), 'utf8'))).toMatchObject({
    strict: true,
  });
  expect(await run()).toMatchObject({
    architecture: { status: 'passed' },
    typescript: { status: 'passed' },
    contracts: { status: 'skipped' },
  });
  await set('src/features/orders/public.ts', 'export const price: number = "wrong";');
  const broken = await run();
  expect(broken).toMatchObject({
    architecture: { status: 'passed' },
    typescript: { status: 'failed' },
  });
  expect(broken['typescript']?.details.join(' ')).toContain('TS2322');
  await set(
    'src/features/orders/public.ts',
    Array.from({ length: 29 }, (_, i) => 'export const value' + i + ' = ' + i + ';').join('\n'),
  );
  expect(await run()).toMatchObject({
    architecture: { status: 'failed' },
    typescript: { status: 'passed' },
  });
}, 30000);

it('rejects disabled type checking on a service file and respects the effective directive', async () => {
  const { run, set } = await fixture();
  const path = 'src/features/orders/public.ts';
  const optOut = '// Header\n// @ts-nocheck\n';
  await set(path, optOut + 'export const price: number = "wrong";');
  const disabled = await run();
  expect(disabled).toMatchObject({ typescript: { status: 'failed' } });
  expect(disabled['typescript']?.details).toContain('Remove @ts-nocheck: ./' + path);
  await set(path, optOut + '// @ts-check\nexport const note = "// @ts-nocheck";');
  expect(await run()).toMatchObject({ typescript: { status: 'passed' } });
}, 30000);

it('prevents shortcuts via unchecked sources, configuration overrides or unsupported selections', async () => {
  const { run, set, root, parent } = await fixture();
  await set('script.js', 'export const example = 1;');
  await set(
    'tsconfig.json',
    JSON.stringify({
      compilerOptions: { strict: true, noImplicitAny: false, noCheck: true },
      include: ['src'],
    }),
  );
  const failed = await run('--project-id', 'api');
  expect(failed).toMatchObject({ typescript: { status: 'failed' } });
  expect(failed['typescript']?.details.join(' ')).toMatch(/Untyped source/);
  expect(failed['typescript']?.details.join(' ')).toMatch(/noImplicitAny/);
  expect(await run('--project-id', 'missing')).toMatchObject({
    validation: { status: 'failed' },
    compilers: { status: 'skipped' },
  });
  expect(await run('--checker', 'local')).toMatchObject({ validation: { status: 'failed' } });
  const config = join(root, 'srijika.backend.json');
  const copy = join(parent, 'copy');
  expect(await runSrijikaCli(['backend', 'workspace', 'create', copy, '--config', config])).toBe(0);
  expect(await readFile(join(copy, 'srijika.backend.json'), 'utf8')).toEqual(
    await readFile(config, 'utf8'),
  );
  await expect(
    runSrijikaCli(['backend', 'workspace', 'create', copy, '--config', config, '--strict']),
  ).rejects.toThrow(/separately/);
  await expect(
    runSrijikaCli(['backend', 'workspace', 'create', copy, '--strict=false']),
  ).rejects.toThrow(/does not accept/);
  await expect(runSrijikaCli(['workspace', 'inspect', root, '--strict'])).rejects.toThrow(
    /Unknown option/,
  );
}, 30000);

it('reports a missing checker separately and propagates strict Python diagnostics', async () => {
  const { run, set } = await fixture('python');
  const checker = fileURLToPath(
    new URL('../../developer-engine/node_modules/pyright/index.js', import.meta.url),
  );
  expect(await run()).toMatchObject({
    architecture: { status: 'passed' },
    python: { status: 'missing' },
  });
  expect(await run('--checker', checker)).toMatchObject({ python: { status: 'passed' } });
  await set(
    'src/features/orders/__init__.py',
    'def total(values: list[int]) -> int:\n    return "invalid"\n',
  );
  expect(await run('--checker', checker)).toMatchObject({ python: { status: 'failed' } });
}, 30000);

it.each(['go', 'rust'])(
  'detects missing %s toolchains',
  async (target) => {
    const { run } = await fixture(target);
    vi.stubEnv('PATH', '');
    try {
      expect(await run()).toMatchObject({
        architecture: { status: 'passed' },
        [target]: { status: 'missing' },
      });
    } finally {
      vi.unstubAllEnvs();
    }
  },
  30000,
);

for (const [target, path, invalid] of [
  ['go', 'src/features/orders/order.go', 'package orders\nconst invalid int = "invalid"\n'],
  ['rust', 'src/features/orders/mod.rs', 'pub fn quantity() -> u32 { "invalid" }\n'],
] as const) {
  it.runIf(process.env['SRIJIKA_TEST_' + target.toUpperCase()] === '1')(
    'propagates ' + target + ' build errors',
    async () => {
      const { run, set } = await fixture(target);
      expect(await run()).toMatchObject({
        architecture: { status: 'passed' },
        [target]: { status: 'passed' },
      });
      await set(path, invalid);
      expect(await run()).toMatchObject({ [target]: { status: 'failed' } });
    },
    120000,
  );
}
