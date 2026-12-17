import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { runBackendMigrations } from '../../src/backend/migrations.js';
import type { Database } from '../rust-rollout-postgres.js';
import { tokens } from '../rust-operations.js';
import { build, poolLimit } from './hosts-build.js';

export { poolLimit };
export type Target = 'typescript' | 'rust' | 'go';
export interface Host {
  binary: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
}

// Never take the migration destination or startup credentials from the parent environment.
export async function provision(work: string, api: string, db: Database) {
  const { rows } = await db.admin.query<{ directory: string; port: string; clean: boolean }>(
    "SELECT current_setting('data_directory') AS directory, current_setting('port') AS port, " +
      "to_regnamespace('srijika_data') IS NULL AND to_regnamespace('srijika_meta') IS NULL AS clean",
  );
  const cluster = rows[0];
  if (
    !cluster?.clean ||
    cluster.directory !== join(work, 'pg') ||
    db.url !==
      'postgresql://postgres@/postgres?host=' +
        encodeURIComponent(cluster.directory) +
        '&port=' +
        cluster.port ||
    !/^postgresql:\/\/orders_runtime:[a-f0-9]{48}@127\.0\.0\.1:\d+\/postgres\?sslmode=disable$/u.test(
      db.runtime,
    ) ||
    new URL(db.runtime).port !== cluster.port
  )
    throw new Error('Expected a fresh disposable PostgreSQL fixture.');
  await runBackendMigrations(api, 'apply', db.url);
  await db.admin.query(
    'ALTER ROLE orders_runtime CONNECTION LIMIT ' +
      poolLimit +
      ';' +
      'GRANT USAGE ON SCHEMA srijika_data,srijika_meta TO orders_runtime;' +
      'GRANT SELECT ON srijika_meta.migrations TO orders_runtime;' +
      'GRANT SELECT,INSERT,UPDATE,DELETE ON srijika_data.items,srijika_data.orders TO orders_runtime;',
  );
}

export async function buildHosts(work: string) {
  const cwd = await mkdtemp(join(work, 'hosts-'));
  const { api, entry, history, rustBinary, goBinary } = await build(cwd);
  return {
    async setup(db: Database) {
      await provision(work, api, db);
      const { editorToken: token, readerToken, scopedToken } = tokens();
      const env = {
        PATH: '',
        DATABASE_URL: db.runtime,
        SRIJIKA_EDITOR_TOKEN: token,
        SRIJIKA_READER_TOKEN: readerToken,
        SRIJIKA_SCOPED_TOKEN: scopedToken,
      };
      const native = (binary: string): Host => ({
        binary,
        args: ['--port', '0'],
        cwd,
        env: { ...env, SRIJIKA_HISTORY_FILE: history },
      });
      const hosts: Record<Target, Host> = {
        typescript: {
          binary: process.execPath,
          args: [entry],
          cwd: api,
          env: { ...env, NODE_ENV: 'production' },
        },
        go: native(goBinary),
        rust: native(rustBinary),
      };
      async function reset() {
        await db.admin.query('TRUNCATE srijika_data.items,srijika_data.orders');
      }
      return { hosts, token, readerToken, reset };
    },
  };
}
