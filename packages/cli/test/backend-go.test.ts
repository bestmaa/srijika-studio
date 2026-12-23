import { mkdtemp, mkdir, realpath, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { runSrijikaCli } from '../src/cli.js';

async function project() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'check-go-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'shared/logging'), { recursive: true });
  await Promise.all([
    writeFile(join(root, 'go.mod'), 'module example.org/shop\n\ngo 1.22\n'),
    writeFile(
      join(root, 'main.go'),
      'package main\n//go:generate touch started\nimport log "example.org/shop/shared/logging"\nfunc main(){ log.Trace() }\n',
    ),
    writeFile(
      join(root, 'shared/logging/log.go'),
      'package logging\nfunc Trace(){ panic("never run") }\n',
    ),
  ]);
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  const run = (...args: string[]) =>
    runSrijikaCli(['backend', 'check', root, '--architecture-only', '--json', ...args]);
  return { root, run, log, report: () => JSON.parse(String(log.mock.lastCall?.[0])) as unknown };
}

it('checks the entire Go package offline and never starts project code', async () => {
  const { root, run, report } = await project();
  const before = await readdir(root, { recursive: true });
  vi.stubEnv('PATH', '');
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  expect(await run()).toBe(0);
  const first = report();
  expect(first).toMatchObject({
    mode: 'architecture-only',
    diagnostics: [],
    files: [
      { path: 'main.go', package: 'main' },
      { path: 'shared/logging/log.go', owner: { kind: 'shared', name: 'logging' } },
    ],
    dependencies: [{ alias: 'log', target: { kind: 'local', path: 'shared/logging/log.go' } }],
  });
  expect(await run('--target', 'go')).toBe(0);
  expect(report()).toEqual(first);
  expect(await readdir(root, { recursive: true })).toEqual(before);
  await writeFile(
    join(root, 'shared/logging/debug.go'),
    'package logging\n' + 'const _ = 1\n'.repeat(28),
  );
  expect(await run('--target', 'go')).toBe(1);
  expect(report()).toMatchObject({ diagnostics: [{ code: 'backend/line-limit', line: 29 }] });
});

it('keeps mixed packages explicit and honors the selected target', async () => {
  const { root, run, report } = await project();
  await writeFile(join(root, 'Cargo.toml'), '[workspace]\n');
  await expect(run()).rejects.toThrow(/Multiple native manifests/);
  expect(await run('--target', 'go')).toBe(0);
  await Promise.all([
    writeFile(join(root, 'package.json'), '{}'),
    writeFile(join(root, 'index.ts'), 'export const ok = true;\n'),
  ]);
  expect(await run('--target', 'go')).toBe(0);
  expect(report()).toMatchObject({
    files: [{ path: 'main.go' }, { path: 'shared/logging/log.go' }],
  });
  await expect(runSrijikaCli(['backend', 'check', root, '--target', 'go'])).rejects.toThrow(
    /architecture-only/,
  );
});

it('checks selected packages only on explicit Go requests and reports omitted local imports', async () => {
  const { root, run, report, log } = await project();
  const config = join(root, 'srijika.go.json');
  const select = (...checkPackages: string[]) =>
    writeFile(config, JSON.stringify({ version: 1, checkPackages }));
  const args = ['--target', 'go', '--check-packages'];
  await expect(run(...args)).rejects.toThrow(/checkPackages/);
  await select('.');
  await expect(run('--check-packages')).rejects.toThrow(/--target go/);
  await expect(run('--target', 'rust', '--check-packages')).rejects.toThrow(/--target go/);
  await expect(runSrijikaCli(['backend', 'check', root, ...args])).rejects.toThrow(
    /--architecture-only/,
  );
  expect(await run(...args)).toBe(1);
  expect(report()).toMatchObject({
    checkPackages: ['.'],
    files: [{ path: 'main.go' }],
    diagnostics: [{ code: 'backend/unresolved' }],
  });
  expect(JSON.stringify(report())).toContain('Include the local dependency in checkPackages');
  await mkdir(join(root, 'unrelated'));
  await writeFile(join(root, 'unrelated/large.go'), ' '.repeat(256 * 1024 + 1));
  await select('.', 'shared/...');
  expect(await run(...args)).toBe(0);
  expect(report()).toMatchObject({
    checkPackages: ['.', 'shared/...'],
    files: [{ path: 'main.go' }, { path: 'shared/logging/log.go' }],
    diagnostics: [],
  });
  expect(await runSrijikaCli(['backend', 'check', root, '--architecture-only', ...args])).toBe(0);
  expect(log).toHaveBeenCalledWith('Partial Go check · Packages: ., shared/...');
  await expect(run('--target', 'go')).rejects.toThrow(/262144-byte read limit/);
});

it('opts into incremental Go checks without mixing partial or non-Go results', async () => {
  const { root, run, report, log } = await project();
  const cache = await realpath(await mkdtemp(join(tmpdir(), 'check-cache-')));
  vi.stubEnv('XDG_CACHE_HOME', cache);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(cache, { recursive: true, force: true });
  });
  const args = ['--target', 'go', '--incremental'];
  await expect(run('--incremental')).rejects.toThrow(/--target go/);
  await expect(run('--target', 'rust', '--incremental')).rejects.toThrow(/--target go/);
  await expect(run(...args, '--check-packages')).rejects.toThrow(/either/);
  await expect(runSrijikaCli(['backend', 'check', root, ...args])).rejects.toThrow(
    /--architecture-only/,
  );
  expect(await run(...args)).toBe(0);
  expect(report()).toMatchObject({
    incremental: {
      checkedPackages: ['.', 'shared/logging'],
      reusedPackages: [],
      persistence: 'saved',
    },
  });
  expect(await runSrijikaCli(['backend', 'check', root, '--architecture-only', ...args])).toBe(0);
  expect(log.mock.calls.flat().join(' ')).toContain('Checked: 0 · Reused: 2');
  await writeFile(join(root, 'main.go'), 'package main\n' + 'const _ = 1\n'.repeat(28));
  expect(await run(...args)).toBe(1);
  expect(report()).toMatchObject({
    incremental: { checkedPackages: ['.'], reusedPackages: ['shared/logging'] },
    diagnostics: [{ code: 'backend/line-limit' }],
  });
  expect(await run(...args)).toBe(1);
  expect(report()).toMatchObject({
    incremental: { checkedPackages: [] },
    diagnostics: [{ code: 'backend/line-limit' }],
  });
  expect(await run('--target', 'go')).toBe(1);
  expect(report()).not.toHaveProperty('incremental');
});
