import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import { planBackendGeneration } from '../src/backend/generation.js';
import { goPostgresGenerator } from '../src/backend/go-postgres-generator.js';
import { inspectBackendIR, serializeBackendIR } from '../src/backend/ir.js';
import { prepare, release } from './go-operations.js';
import { verifyOperations } from './operation-contract.js';

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
const repo = fileURLToPath(new URL('../../../', import.meta.url));

it.each(['examples/go-postgres', 'packages/go-operations'])(
  'checks %s ownership and 28-line source budgets',
  async (name) => {
    const report = await inspectBackendArchitecture(join(repo, name), 'go');
    expect(report.diagnostics).toEqual([]);
    expect(report.files.length).toBeGreaterThan(0);
    expect(report.files.every((file) => file.meaningfulLines <= 28)).toBe(true);
  },
);

it('preserves the Rust Orders contract and regenerates the same PostgreSQL bindings', async () => {
  const work = await realpath(await mkdtemp(join(tmpdir(), 'go-operations-')));
  onTestFinished(() => rm(work, { recursive: true, force: true }));
  const root = await prepare(work);
  const [rust, go, plan] = await Promise.all([
    inspectBackendIR(join(repo, 'examples/rust-postgres'), 'rust'),
    inspectBackendIR(root, 'go'),
    planBackendGeneration(root, goPostgresGenerator, 'go'),
  ]);
  expect(rust.diagnostics).toEqual([]);
  expect(go.diagnostics).toEqual([]);
  expect(serializeBackendIR(go.ir!)).toBe(serializeBackendIR(rust.ir!));
  const registry: unknown = JSON.parse(
    await readFile(join(root, plan.directory, 'routes.json'), 'utf8'),
  );
  expect(registry).toContainEqual(
    expect.objectContaining({
      path: '/api/tickets/:id',
      canonical: '/api/orders/:id',
      method: 'GET',
      policy: 'reader',
      operation: 'read',
    }),
  );
  expect(registry).toContainEqual(
    expect.objectContaining({
      path: '/api/orders/:id/cancel',
      method: 'POST',
      policy: 'editor',
      action: 'orders.cancel',
    }),
  );
  expect(registry).not.toContainEqual(
    expect.objectContaining({ resource: 'orders', method: 'DELETE' }),
  );
  expect(plan.changes.length).toBeGreaterThan(0);
  expect(plan.changes.every(({ kind }) => kind === 'unchanged')).toBe(true);
});

it.runIf(process.env['SRIJIKA_TEST_GO'] === '1' && !!bin)(
  'checks the release Go Orders binary over HTTP and direct calls, then reads durable rows after restart',
  () => verifyOperations('go', bin!, prepare, release),
  540_000,
);
