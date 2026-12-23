import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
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
import type { Call, Order, Tokens } from './rust-operations.js';

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
const repo = fileURLToPath(new URL('../../../', import.meta.url));

function withAliases(work: string) {
  return prepare(work, async (root) => {
    const file = join(root, 'srijika.bindings.json');
    const data = JSON.parse(await readFile(file, 'utf8')) as { routes: unknown[] };
    const alias = { method: 'GET', access: 'managed', preserveTrailingSlash: true };
    data.routes.push(
      { ...alias, path: '/api/orders/', operation: 'orders.list' },
      { ...alias, path: '/api/legacy/:id/', operation: 'orders.read' },
      { ...alias, path: '/api/legacy/:id/', method: 'PATCH', operation: 'orders.update' },
    );
    await writeFile(file, JSON.stringify(data));
  });
}

async function exactAliases(call: Call, actors: Tokens, row: Order) {
  const { readerToken, editorToken, scopedToken } = actors;
  const legacy = '/api/legacy/' + row.id;
  expect((await call('', 'GET', legacy + '/')).status).toBe(403);
  expect(await call(readerToken, 'GET', legacy + '/')).toEqual({
    status: 200,
    body: { data: row },
  });
  const scoped = { id: row.id, note: row.note };
  expect(await call(scopedToken, 'GET', '/api/orders/?filter.note=Beta%20updated')).toEqual({
    status: 200,
    body: { data: [scoped], page: { limit: 25, offset: 0, hasMore: false } },
  });
  const update = { note: row.note };
  expect((await call(readerToken, 'PATCH', legacy + '/', update)).status).toBe(403);
  expect(await call(editorToken, 'PATCH', legacy + '/', update)).toEqual({
    status: 200,
    body: { data: row },
  });
  for (const wrong of [
    legacy,
    legacy + '//',
    legacy + '/nested',
    legacy + '/nested/',
    '/api/legacy//',
    '/api/orders//',
  ]) {
    expect((await call(readerToken, 'GET', wrong)).status, wrong).toBe(404);
  }
}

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
  const root = await withAliases(work);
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
      path: '/api/legacy/:id/',
      preserveTrailingSlash: true,
      canonical: '/api/orders/:id',
      method: 'GET',
      policy: 'reader',
      operation: 'read',
    }),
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
  () => verifyOperations('go', bin!, withAliases, release, exactAliases),
  540_000,
);
