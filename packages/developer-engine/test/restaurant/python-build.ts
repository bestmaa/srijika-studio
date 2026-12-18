import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect } from 'vitest';
import { exportBackend } from '../../src/backend/export.js';
import { applyBackendGeneration, planBackendGeneration } from '../../src/backend/generation.js';
import { planBackendMigration, verifyBackendRuntime } from '../../src/backend/migrations.js';
import { pythonGenerator } from '../../src/backend/python-generator.js';
import { traceImpact } from '../../src/backend/impact.js';
import { loadBackendImpact } from '../../src/backend/workspace-impact.js';
import { workspace } from '../rust-identity.js';
import type { Database } from '../rust-rollout-postgres.js';
import { disposable, install } from './build.js';
import { pilot } from './origin.js';
import { compileHono, launch } from './runtime.js';
import { pythonHost, type Mode } from './python-host.js';

const cli = fileURLToPath(new URL('../../../../packages/cli/dist/cli.mjs', import.meta.url));

async function declarations(api: string) {
  // Only the two fresh starter copies are touched. Reuse the existing five pilot declarations.
  await rm(join(api, 'src/features/orders'), { recursive: true });
  await install(api);
}

async function checkImpact(project: string, api: string) {
  await Promise.all(
    ['srijika.connections.json', 'workflow.sql', 'web', 'checks'].map((name) =>
      cp(join(pilot, name), join(project, name), {
        recursive: true,
        errorOnExist: true,
        force: false,
      }),
    ),
  );
  const { graph, target } = await loadBackendImpact(api, undefined, 'python');
  expect(target).toBe('python');
  const price = traceImpact(graph, 'meals/field/price_cents', 'downstream', { limit: 100 });
  const affected = price.items.map(({ node }) => node.id);
  expect(affected).toEqual(
    expect.arrayContaining([
      'screen/menu',
      'screen/tickets',
      'screen/payment',
      'test/ledger',
      'tabs/field/total_cents',
      'receipts/field/total_cents',
    ]),
  );
}

async function candidate(root: string, previous: string) {
  const project = join(root, 'python');
  const directory = join(project, 'apps/api');
  await promisify(execFile)(
    process.execPath,
    [
      process.env['SRIJIKA_RELEASE_CLI'] ?? cli,
      'backend',
      'workspace',
      'create',
      project,
      '--target',
      'python',
      '--mode',
      'managed',
      '--adapter',
      'starter',
      '--auth',
      'builtin',
      '--database',
      'postgres',
      '--apps',
      'admin',
    ],
    { cwd: root, timeout: 60_000, env: { PATH: process.env['PATH'], HOME: process.env['HOME'] } },
  );
  await declarations(directory);
  await mkdir(join(directory, 'migrations'), { recursive: true });
  await cp(join(previous, 'migrations/srijika'), join(directory, 'migrations/srijika'), {
    recursive: true,
    errorOnExist: true,
    force: false,
  });
  const plan = await planBackendGeneration(directory, pythonGenerator);
  await applyBackendGeneration(directory, plan.planId, pythonGenerator);
  await checkImpact(project, directory);
  return { directory, output: join(directory, plan.directory) };
}

async function compare(api: string, python: string, db: Database) {
  const [original, candidate] = await Promise.all([
    exportBackend(api),
    exportBackend(python, undefined, { target: 'python' }),
  ]);
  expect(candidate.revision).toBe(original.revision);
  expect(candidate.files).toEqual(original.files);
  expect(candidate.files).toEqual(expect.arrayContaining(['openapi.json', 'client.mjs']));
  for (const file of original.files) {
    const [a, b] = await Promise.all([
      readFile(join(api, original.directory, file)),
      readFile(join(python, candidate.directory, file)),
    ]);
    expect(a.equals(b), file + ' compatibility').toBe(true);
  }
  for (const [target, path] of [
    ['typescript', api],
    ['python', python],
  ] as const) {
    expect(await planBackendMigration(path, { target, dryRun: true })).toEqual({
      id: null,
      sql: '',
      warnings: [],
    });
    expect(await verifyBackendRuntime(path, target, db.runtime)).toEqual({
      verified: true,
      applied: ['000001'],
    });
  }
  return join(api, original.directory, 'client.mjs');
}

export async function buildPython(work: string, db: Database) {
  await disposable(work, db);
  const root = await mkdtemp(join(work, 'pilot-'));
  const [hono, api] = await Promise.all([
    compileHono(root),
    workspace(root, db.admin, db.url, undefined, declarations),
  ]);
  const { directory, output } = await candidate(root, api);
  await db.admin.query(await readFile(join(pilot, 'workflow.sql'), 'utf8'));
  const client = await compare(api, directory, db);
  const grants = await db.admin.query<{ name: string; privileged: boolean }>(
    [
      "SELECT relname AS name, has_any_column_privilege('orders_runtime',oid,'UPDATE')",
      "OR has_column_privilege('orders_runtime',oid,'id','INSERT') AS privileged",
      "FROM pg_class WHERE relnamespace='srijika_data'::regnamespace",
      "AND relname IN ('tabs','preparations','receipts')",
    ].join(' '),
  );
  expect(grants.rows).toHaveLength(3);
  expect(grants.rows.every((r) => !r.privileged)).toBe(true);
  return {
    api: directory,
    client,
    verify: () => compare(api, directory, db),
    hono: (origin: string) => launch(hono, 'typescript', origin, api, db.runtime, ''),
    python: (mode: Mode, origin: string, assets: string) =>
      pythonHost(mode, origin, assets, directory, output, db.runtime),
  };
}
