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
  return { root, run, report: () => JSON.parse(String(log.mock.lastCall?.[0])) as unknown };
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
