import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { connect } from 'node:net';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Client } from 'pg';
import { expect, vi } from 'vitest';
import { cancelled, type order } from './compatibility/orders.js';
import type { client } from './rust-rollout.js';

const exec = promisify(execFile);
export interface Database {
  url: string;
  runtime: string;
  admin: Client;
}

export async function restored(
  bin: string,
  work: string,
  source: Database,
  name: 'clean' | 'staging',
  run: (copy: Database) => Promise<void>,
) {
  const archive = join(work, name + '.dump');
  const url = source.url.replace('/postgres?', '/' + name + '?');
  const runtime = source.runtime.replace('/postgres?', '/' + name + '?');
  // Only disposable, local socket URLs are passed to the PostgreSQL tools.
  await exec(join(bin, 'pg_dump'), ['--format=custom', '--file', archive, '--dbname', source.url], {
    timeout: 30_000,
  });
  await source.admin.query('CREATE DATABASE ' + name);
  await exec(
    join(bin, 'pg_restore'),
    ['--exit-on-error', '--single-transaction', '--dbname', url, archive],
    { timeout: 30_000 },
  );
  const admin = new Client({ connectionString: url });
  await admin.connect();
  try {
    expect(
      (await admin.query<{ name: string }>('SELECT current_database() AS name')).rows[0]?.name,
    ).toBe(name);
    await run({ admin, url, runtime });
  } finally {
    await admin.end();
  }
}

export async function snapshot(bin: string, db: Database) {
  const { stdout } = await exec(join(bin, 'pg_dump'), ['--schema-only', '--dbname', db.url], {
    timeout: 30_000,
  });
  const schema = createHash('sha256')
    .update(stdout.replace(/^\\(?:un)?restrict .+$/gm, ''))
    .digest('hex');
  const tables = await db.admin.query<{ name: string }>(
    "SELECT tablename AS name FROM pg_tables WHERE schemaname='srijika_data' ORDER BY tablename",
  );
  const summaries: Record<string, { count: number; digest: string }> = {};
  // Hash in PostgreSQL so snapshots and assertion diagnostics never contain credentials.
  for (const { name } of tables.rows) {
    if (!/^[a-z][a-z_0-9]*$/.test(name)) throw new Error('Unexpected table name.');
    const sql = `SELECT count(*)::int AS count,
      encode(sha256(convert_to(coalesce(jsonb_agg(t ORDER BY id)::text,'[]'),'UTF8')),'hex') AS digest
      FROM srijika_data."${name}" t`;
    const result = await db.admin.query<{ count: number; digest: string }>(sql);
    summaries[name] = result.rows[0]!;
  }
  const history = await db.admin.query<{ id: string; checksum: string }>(
    'SELECT id,checksum FROM srijika_meta.migrations ORDER BY id',
  );
  return { schema, history: history.rows, summaries };
}

function refused(origin: string) {
  return new Promise<boolean>((resolve) => {
    const socket = connect({ host: '127.0.0.1', port: Number(new URL(origin).port) });
    socket.setTimeout(300, () => socket.destroy());
    socket.once('connect', () => socket.destroy());
    socket.once('error', (e: NodeJS.ErrnoException) => resolve(e.code === 'ECONNREFUSED'));
    socket.once('close', () => resolve(false));
  });
}

export async function drain(
  admin: Client,
  origin: string,
  stop: () => void,
  orders: ReturnType<typeof client>['orders'],
  row: ReturnType<typeof order>,
) {
  await admin.query('BEGIN');
  let pending;
  try {
    await admin.query("SET LOCAL idle_in_transaction_session_timeout='8s'");
    await admin.query('SELECT id FROM srijika_data.orders WHERE id=$1 FOR UPDATE', [row.id]);
    pending = Promise.allSettled([orders.cancel({ id: row.id, input: { grams: 100 } })]);
    await vi.waitFor(
      async () => {
        await admin.query('SELECT pg_stat_clear_snapshot()');
        const waiting = await admin.query(`SELECT pid FROM pg_stat_activity
        WHERE usename='orders_runtime' AND datname=current_database() AND wait_event_type='Lock'
          AND pg_backend_pid()=ANY(pg_blocking_pids(pid))`);
        expect(waiting.rowCount).toBe(1);
      },
      { interval: 20, timeout: 2500 },
    );
    stop();
    await vi.waitFor(async () => expect(await refused(origin)).toBe(true), {
      interval: 20,
      timeout: 2000,
    });
  } finally {
    await admin.query('ROLLBACK');
  }
  const [reply] = await pending;
  if (reply.status === 'rejected') throw new Error('In-flight cancellation failed to drain.');
  expect(reply.value).toEqual({ data: cancelled(row) });
}
