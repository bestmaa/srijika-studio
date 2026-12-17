import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile, readFile, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import { expect, it } from 'vitest';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import { planDatabase, type DatabaseSchema } from '../src/backend/postgres-plan.js';

it('requires an explicit field rename to preserve existing data', () => {
  const id = { type: 'uuid', primary: true } as const;
  const before: DatabaseSchema = { orders: { id, note: { type: 'text' } } };
  const after: DatabaseSchema = { orders: { id, message: { type: 'text' } } };
  expect(planDatabase(before, after).warnings.join(' ')).toContain('Dropping orders.note');
  expect(planDatabase(before, after, 'orders.note=message').sql).toEqual([
    'ALTER TABLE "srijika_data"."orders" RENAME COLUMN "note" TO "message"',
  ]);
});

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
it.skipIf(!bin)(
  'applies, retries, rolls back and detects modified history on real PostgreSQL',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'srijika-pg-'));
    const data = join(root, 'data');
    const src = join(root, 'src/features/orders/orders.resource.ts');
    const url = 'postgresql://postgres@/postgres?host=' + encodeURIComponent(root);
    const client = new Client({ connectionString: url });
    let started = false;
    try {
      execFileSync(join(bin!, 'initdb'), [
        '-D',
        data,
        '-U',
        'postgres',
        '-A',
        'trust',
        '--no-locale',
      ]);
      execFileSync(join(bin!, 'pg_ctl'), [
        '-D',
        data,
        '-l',
        join(root, 'postgres.log'),
        '-o',
        '-k ' + root + " -c listen_addresses=''",
        '-w',
        'start',
      ]);
      started = true;
      await mkdir(join(root, 'src/features/orders'), { recursive: true });
      const declaration = (name: string, extra = '') =>
        "export default {id:'orders',fields:{id:{type:'uuid',primary:true}," +
        name +
        ":{type:'text',unique:true}" +
        extra +
        '},operations:{}};';
      await writeFile(src, declaration('note'));
      await planBackendMigration(root);
      expect((await runBackendMigrations(root, 'inspect', url)).pending).toEqual(['000001']);
      await Promise.all([
        runBackendMigrations(root, 'apply', url),
        runBackendMigrations(root, 'apply', url),
      ]);
      await client.connect();
      await client.query("INSERT INTO srijika_data.orders(note) VALUES ('hello')");
      await writeFile(src, declaration('message'));
      await planBackendMigration(root, { rename: 'orders.note=message' });
      await runBackendMigrations(root, 'apply', url);
      expect(
        (await client.query<{ message: string }>('SELECT message FROM srijika_data.orders')).rows[0]
          ?.message,
      ).toBe('hello');
      await writeFile(src, declaration('message', ",qty:{type:'integer',required:true}"));
      expect((await planBackendMigration(root)).warnings[0]).toContain('Backfill');
      await expect(runBackendMigrations(root, 'apply', url)).rejects.toThrow('23502');
      expect((await runBackendMigrations(root, 'inspect', url)).pending).toEqual(['000003']);
      const last = join(root, 'migrations/srijika/000003/up.sql');
      const sql = await readFile(last, 'utf8');
      await writeFile(
        last,
        sql.replace('ALTER COLUMN "qty" SET NOT NULL', 'ALTER COLUMN "qty" SET DEFAULT 1').trim() +
          '\nUPDATE srijika_data.orders SET qty=1;\nALTER TABLE srijika_data.orders ALTER COLUMN qty SET NOT NULL;\n',
      );
      const { reviewId } = await runBackendMigrations(root, 'inspect', url);
      if (!reviewId) throw new Error('Expected a review of the hand-edited backfill.');
      await expect(runBackendMigrations(root, 'apply', url)).rejects.toThrow(/review/i);
      await runBackendMigrations(root, 'apply', url, { review: reviewId });
      expect((await planBackendMigration(root)).id).toBeNull();
      await appendFile(last, '-- changed\n');
      await expect(runBackendMigrations(root, 'apply', url)).rejects.toThrow('history conflict');
    } finally {
      await client.end();
      if (started) execFileSync(join(bin!, 'pg_ctl'), ['-D', data, '-w', 'stop']);
      await rm(root, { recursive: true, force: true });
    }
  },
  30000,
);
