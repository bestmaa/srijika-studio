import { cp, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import { applyBackendGeneration, planBackendGeneration } from '../src/backend/generation.js';
import { goPostgresGenerator } from '../src/backend/go-postgres-generator.js';
import { tools } from './go-tools.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const generated = '.srijika/generated/backend/go-postgres';

export async function prepare(work: string, install?: (root: string) => Promise<void>) {
  const source = join(repo, 'examples/go-postgres');
  const root = join(work, 'go-postgres');
  await mkdir(root);
  await Promise.all(
    ['go.mod', 'src', 'cmd', 'srijika.bindings.json'].map((file) =>
      cp(join(source, file), join(root, file), { recursive: true }),
    ),
  );
  await install?.(root);
  const plan = await planBackendGeneration(root, goPostgresGenerator, 'go');
  expect(plan.directory).toBe(generated);
  expect(plan.manifest).toMatchObject({ generator: 'go-postgres', target: 'go' });
  await applyBackendGeneration(root, plan.planId, goPostgresGenerator, 'go');
  return root;
}

export async function release(root: string, work: string) {
  const { go, env, format } = tools(work);
  const operations = join(repo, 'packages/go-operations');
  const identity = join(repo, 'packages/go-identity');
  const modules = [
    root,
    join(root, generated),
    join(repo, 'examples/go-http'),
    join(repo, 'packages/go-storage'),
    operations,
    identity,
  ];
  await go(['work', 'init', ...modules], work, { GOWORK: 'off' });
  env.GOPROXY = process.env['GOPROXY'] ?? 'https://proxy.golang.org';
  for (const dir of [operations, identity, root]) {
    await format(dir);
    await go(['vet', '-mod=readonly', './...'], dir);
    await go(['test', '-mod=readonly', './...'], dir);
  }
  const binary = join(work, process.platform === 'win32' ? 'orders.exe' : 'orders');
  await go(
    ['build', '-mod=readonly', '-trimpath', '-ldflags=-s -w', '-o', binary, './cmd/orders'],
    root,
  );
  return binary;
}
