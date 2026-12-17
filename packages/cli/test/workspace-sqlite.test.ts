import { execFile } from 'node:child_process';
import { mkdtemp, readFile, realpath, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  planBackendMigration,
  promoteLocalDatabase,
  runBackendMigrations,
} from '@srijika/developer-engine';
import {
  originalClient,
  tokens,
  withOrders,
  type Call,
} from '../../developer-engine/test/rust-operations.js';
import {
  amend,
  baseline,
  parity,
  type State,
} from '../../developer-engine/test/rollout-requests.js';
import { withPostgres } from '../../developer-engine/test/rust-postgres.js';
import { runSrijikaCli } from '../src/cli.js';

const pg = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
const exec = promisify(execFile);
async function checkRoles(call: Call, state: State) {
  const url = '/api/_modules/roles/matrix';
  expect(await call('', 'GET', url, undefined, state.member.cookie)).toMatchObject({
    status: 200,
    body: { data: [{ department: 'global', role: 'List', permission: 'GET /api/orders' }] },
  });
}
const targets = ['go', 'rust'] as const;
type Target = (typeof targets)[number];
let work: string;
beforeEach(async () => {
  work = await realpath(await mkdtemp(join(tmpdir(), 'local-host-')));
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.stubEnv('DATABASE_URL', undefined);
  vi.stubEnv('MIGRATION_DATABASE_URL', undefined);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(work, { recursive: true, force: true });
});

function output(): unknown {
  return JSON.parse(String(vi.mocked(console.log).mock.lastCall?.[0]));
}

function create(project: string, target: Target, ...options: string[]) {
  return runSrijikaCli([
    'backend',
    'workspace',
    'create',
    project,
    '--target',
    target,
    '--database',
    'sqlite',
    ...options,
  ]);
}

it.each(targets)(
  'previews the %s driver and actual SQL without creating the destination',
  async (target) => {
    const project = join(work, 'local');
    const api = join(project, 'apps/api');
    expect(await create(project, target, '--apps', 'admin', '--dry-run')).toBe(0);
    const preview = output();
    expect(preview).toMatchObject({
      driver: 'sqlite',
      choice: { target },
    });
    expect(await readdir(work)).toEqual([]);
    expect(await create(project, target, '--apps', 'admin')).toBe(0);
    const planned = await planBackendMigration(api, { target, dryRun: true });
    expect(planned.sql).toContain('srijika_data_accounts');
    expect(preview).toMatchObject({ migration: planned });
    await expect(promoteLocalDatabase(api, undefined, { target })).rejects.toThrow('--review');
    expect(await readdir(join(api, '.srijika'))).not.toContain('local-db');
  },
  30000,
);

async function build(project: string, target: Target) {
  const options = { cwd: project, timeout: 420000 };
  if (target === 'go') {
    await exec('go', ['build', '-mod=readonly', '-o', 'orders', './apps/api/cmd/orders'], {
      ...options,
      env: { ...process.env, CGO_ENABLED: '1', GOWORK: join(project, 'go.work') },
    });
    return join(project, 'orders');
  }
  const dir = join(work, 'target');
  await exec(
    'cargo',
    ['build', '--quiet', '--locked', '--manifest-path', 'apps/api/Cargo.toml', '--target-dir', dir],
    options,
  );
  return join(dir, 'debug', 'srijika-orders');
}

for (const target of targets) {
  const enabled = process.env['SRIJIKA_TEST_' + target.toUpperCase()] === '1';
  it.runIf(enabled && pg)(
    'moves ' +
      target +
      ' from local SQLite to PostgreSQL with the original order, owner and session',
    async () => {
      const cwd = join(work, 'project');
      const api = join(cwd, 'apps/api');
      const file = join(api, '.srijika/local-db/data.sqlite');
      const selection = () =>
        readFile(join(api, 'srijika.database.json'), 'utf8').then(
          (raw) => JSON.parse(raw) as { driver: string },
        );
      expect(await create(cwd, target, '--mode', 'hybrid', '--apps', 'admin')).toBe(0);
      await planBackendMigration(api, { target });
      await runBackendMigrations(api, 'apply');
      const binary = await build(cwd, target);
      // The explicit API path owns the database as well as the identity configuration.
      const runtime = { cwd: work, binary, url: '', managed: api, tokens: tokens() };
      const sdk = await originalClient(work);
      let state: State;
      await withOrders(runtime, 'http', async (call, origin) => {
        state = await baseline(
          origin,
          { api, work, binary, runtime: '', history: '', tokens: runtime.tokens },
          sdk,
        );
        await parity(origin, state);
        await checkRoles(call, state);
      });
      const promote = (...flags: string[]) =>
        runSrijikaCli(['backend', 'promote', api, '--target', target, ...flags]);
      async function preview() {
        expect(await promote('--dry-run')).toBe(0);
        const plan = output();
        expect(plan).toMatchObject({
          driver: 'sqlite',
          target,
          destination: 'postgres',
          rows: { accounts: '2', orders: '2', memberships: '1' },
        });
        expect(JSON.stringify(plan)).not.toContain('postgresql://');
        const { reviewId } = plan as { reviewId: string };
        expect(reviewId).toMatch(/^[a-f0-9]{64}$/u);
        return reviewId;
      }
      await withPostgres(work, pg!, async ({ admin, url, reader, runtime: remote }) => {
        vi.stubEnv('DATABASE_URL', remote);
        vi.stubEnv('MIGRATION_DATABASE_URL', url);
        const first = await preview();
        await admin.query('CREATE SCHEMA srijika_data');
        await expect(
          promoteLocalDatabase(api, undefined, { target, review: first }),
        ).rejects.toThrow('already contains');
        await admin.query('DROP SCHEMA srijika_data');
        await withOrders(runtime, 'http', async (_call, origin) => {
          state = await amend(origin, state, 'Edited after review');
        });
        await expect(
          promoteLocalDatabase(api, undefined, { target, review: first }),
        ).rejects.toThrow('stale');
        const snapshot = await readFile(file);
        vi.stubEnv('MIGRATION_DATABASE_URL', reader);
        const limited = await preview();
        await expect(
          promoteLocalDatabase(api, undefined, { target, review: limited }),
        ).rejects.toThrow('could not complete');
        expect((await selection()).driver).toBe('sqlite');
        vi.stubEnv('MIGRATION_DATABASE_URL', url);
        await expect(
          promoteLocalDatabase(api, undefined, { target, review: limited }),
        ).rejects.toThrow('stale');
        const config = join(api, 'srijika.database.json');
        const initial = await readFile(config);
        const reviewed = await preview();
        expect(await promote('--review', reviewed)).toBe(0);
        expect((await selection()).driver).toBe('postgres');
        // Rehearse the recovery window between remote commit and local file rename.
        const committed = await readFile(config);
        await writeFile(config, initial);
        await expect(
          promoteLocalDatabase(api, undefined, { target, review: reviewed }),
        ).rejects.toThrow('already contains');
        expect((await selection()).driver).toBe('sqlite');
        expect((await readFile(file)).equals(snapshot)).toBe(true);
        const linked = await admin.query(
          'SELECT DISTINCT username FROM srijika_data.sessions s JOIN srijika_data.accounts a ON s.account=a.id ORDER BY username',
        );
        expect(linked.rows).toEqual([{ username: 'owner' }, { username: 'service' }]);
        await writeFile(config, committed);
        await admin.query(
          'GRANT USAGE ON SCHEMA srijika_data,srijika_meta TO orders_runtime; GRANT SELECT ON srijika_meta.migrations TO orders_runtime; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA srijika_data TO orders_runtime;',
        );
        await withOrders({ ...runtime, url: remote }, 'http', async (call, origin) => {
          await parity(origin, state);
          await checkRoles(call, state);
          const order = await state.sdkClient.orders.cancel({
            id: state.beta.id,
            input: { grams: 100 },
          });
          expect(order.data.cancel_count).toBe(1);
        });
      });
    },
    600000,
  );
}
