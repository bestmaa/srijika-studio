import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { onTestFinished } from 'vitest';
import { applyBackendGeneration, planBackendGeneration } from '../src/backend/generation.js';
import { goPostgresGenerator } from '../src/backend/go-postgres-generator.js';
import { rustPostgresGenerator } from '../src/backend/rust-postgres-generator.js';

const execute = promisify(execFile);
const repo = fileURLToPath(new URL('../../../', import.meta.url));
export const generators = [goPostgresGenerator, rustPostgresGenerator];
export async function project() {
  const work = await realpath(await mkdtemp(join(tmpdir(), 'sj-quote-')));
  onTestFinished(() => rm(work, { force: true, recursive: true }));
  const root = join(work, 'examples/native-gateways');
  await mkdir(join(root, 'bin'), { recursive: true });
  for (const name of [
    'src',
    'cmd',
    'gateways',
    'go.mod',
    'Cargo.toml',
    'Cargo.lock',
    'srijika.bindings.json',
    'srijika.gateways.json',
  ]) {
    await cp(join(repo, 'examples/native-gateways', name), join(root, name), { recursive: true });
  }
  return { root, work };
}
export async function generate(root: string) {
  for (const generator of generators) {
    const plan = await planBackendGeneration(root, generator);
    await applyBackendGeneration(root, plan.planId, generator);
  }
}
export async function prerequisites(root: string, work: string) {
  for (const name of ['operations', 'storage', 'gateways']) {
    const part = 'crates/backend-' + name;
    for (const item of ['src', 'Cargo.toml'])
      await cp(join(repo, part, item), join(work, part, item), { recursive: true });
  }
  await execute(process.env['SRIJIKA_TEST_CC'] ?? 'cc', [
    join(repo, 'tests/fixtures/backend/shipping.c'),
    '-O2',
    '-o',
    join(root, 'bin/shipping'),
  ]);
  const modules = [
    root,
    join(root, '.srijika/generated/backend/go-postgres'),
    ...['storage', 'operations', 'gateways'].map((dir) => join(repo, 'packages/go-' + dir)),
  ];
  await execute('go', ['work', 'init', ...modules], {
    cwd: work,
    env: { ...process.env, GOWORK: 'off' },
  });
}
export async function buildHosts(root: string, work: string) {
  const target = resolve(process.env['CARGO_TARGET_DIR'] || join(work, 'target'));
  const path = join(work, 'quote');
  const go = { cwd: root, timeout: 180000, env: { ...process.env, GOWORK: join(work, 'go.work') } };
  await execute('go', ['vet', '-mod=readonly', './...'], go);
  await execute('go', ['build', '-mod=readonly', '-o', path, './cmd/quote'], go);
  await execute('cargo', ['build', '--locked', '--target-dir', target], {
    cwd: root,
    timeout: 420000,
  });
  return [path, join(target, 'debug', 'srijika-quote')];
}
export function nativeCall(root: string, binary: string, db: string, id: string, url?: string) {
  return async (grams: number) => {
    const { stdout } = await execute(binary, [], {
      cwd: root,
      timeout: 10000,
      env: {
        PATH: '',
        DATABASE_URL: db,
        ORDER_ID: id,
        GRAMS: String(grams),
        SHIPPING_URL: url ?? '',
      },
    });
    return JSON.parse(stdout) as { status: number; body: unknown };
  };
}

export async function markWorker(root: string) {
  await writeFile(join(root, 'bin/shipping'), '#!/bin/sh\n: > launched\n', { mode: 0o700 });
}
