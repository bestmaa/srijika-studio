import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { performance } from 'node:perf_hooks';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { inspectBackend } from '../src/backend/compiler.js';
import { initializeBackend } from '../src/backend/database.js';
import { planBackendMigration, runBackendMigrations } from '../src/backend/migrations.js';
import { poolSettings, postgresSessions } from '../src/backend/postgres-pool.js';
import type { PoolEvent, PostgresSession } from '../src/backend/runtime-bindings.js';
import { createBackendService } from '../src/backend/service.js';
import { withPostgres } from './rust-postgres.js';

function gate<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((finish) => {
    resolve = finish;
  });
  return { resolve, promise };
}

it('validates bounded connection settings without echoing credentials', async () => {
  expect(poolSettings().limits).toEqual({
    maxConnections: 10,
    maxWaiting: 1024,
    connectionTimeoutMs: 10000,
    idleTimeoutMs: 10000,
  });
  for (const invalid of [
    { maxConnections: 0 },
    { maxConnections: 1001 },
    { maxWaiting: 1.2 },
    { maxWaiting: 10001 },
    { connectionTimeoutMs: 0 },
    { connectionTimeoutMs: 300001 },
    { idleTimeoutMs: Infinity },
    { idleTimeoutMs: 3600001 },
  ])
    expect(() => poolSettings(invalid)).toThrow('Invalid PostgreSQL pool limit.');
  const failure = () => {
    throw new Error('private-connection-string');
  };
  await expect(postgresSessions('private', poolSettings({ createPool: failure }))).rejects.toThrow(
    /^PostgreSQL pool unavailable\.$/,
  );
});

it('queues work in order, limits pending callers, and cleans up after provider and transaction failures', async () => {
  const events: PoolEvent[] = [];
  const release = vi.fn<PostgresSession['release']>(() => Promise.resolve());
  const end = vi.fn(() => Promise.resolve());
  const connection = { query: () => Promise.resolve({ rows: [] }), release };
  const connect = vi
    .fn(() => Promise.resolve(connection))
    .mockRejectedValueOnce(new Error('private'));
  const sessions = await postgresSessions(
    'private',
    poolSettings({
      maxConnections: 1,
      maxWaiting: 1,
      createPool(limits) {
        expect(limits.maxConnections).toBe(1);
        return { connect, end };
      },
      observe(event) {
        events.push(event);
        throw new Error('ignored');
      },
    }),
  );
  const ok = () => sessions.run((db) => db.query('SELECT 1'));
  await expect(ok()).rejects.toMatchObject({
    status: 503,
    message: 'PostgreSQL pool unavailable.',
  });
  await expect(sessions.run(() => Promise.reject(new Error('rollback')))).rejects.toThrow(
    'rollback',
  );
  expect(release).toHaveBeenLastCalledWith(true);
  const started = gate<void>(),
    finish = gate<void>();
  const slow = sessions.run(() => {
    started.resolve();
    return finish.promise;
  });
  await started.promise;
  const waiting = ok();
  await expect(ok()).rejects.toMatchObject({ status: 503 });
  expect(connect).toHaveBeenCalledTimes(3);
  const closing = sessions.close();
  expect(end).not.toHaveBeenCalled();
  await expect(ok()).rejects.toMatchObject({ status: 503 });
  finish.resolve();
  await Promise.all([slow, waiting, closing, sessions.close()]);
  expect(end).toHaveBeenCalledOnce();
  expect(release.mock.calls).toEqual([[true], [false], [false]]);
  expect(events.map((e) => e.outcome)).toEqual([
    'unavailable',
    'acquired',
    'discarded',
    'acquired',
    'busy',
    'released',
    'acquired',
    'released',
  ]);
  expect(events.every((e) => e.active <= 1 && e.waiting <= 1 && e.waitMs >= 0)).toBe(true);
  expect(JSON.stringify(events)).not.toContain('private');
});

it('times out queued and connecting callers and discards a late connection before shutdown', async () => {
  const delayed = gate<PostgresSession>();
  const release = vi.fn();
  const end = vi.fn(() => Promise.resolve());
  const events: PoolEvent[] = [];
  let cancelled = false;
  const sessions = await postgresSessions(
    'private',
    poolSettings({
      maxConnections: 1,
      connectionTimeoutMs: 10,
      observe: (event) => events.push(event),
      createPool: () => ({
        end,
        connect(signal) {
          signal.addEventListener('abort', () => {
            cancelled = true;
          });
          return delayed.promise;
        },
      }),
    }),
  );
  const task = vi.fn(() => Promise.resolve());
  const attempts = await Promise.allSettled([sessions.run(task), sessions.run(task)]);
  expect(attempts.map((attempt) => attempt.status)).toEqual(['rejected', 'rejected']);
  expect(cancelled).toBe(true);
  expect(task).not.toHaveBeenCalled();
  const closing = sessions.close();
  delayed.resolve({ query: () => Promise.resolve({ rows: [] }), release });
  await closing;
  expect(release).toHaveBeenCalledExactlyOnceWith(true);
  expect(end).toHaveBeenCalledOnce();
  expect(events.map((e) => e.outcome)).toEqual(['timeout', 'timeout', 'discarded']);
});

it('checks elapsed time before and after connecting even when timers have not fired', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const release = vi.fn();
  const client = { query: () => Promise.resolve({ rows: [] }), release };
  const connect = vi.fn(() => Promise.resolve(client));
  const events: PoolEvent[] = [];
  const sessions = await postgresSessions(
    'private',
    poolSettings({
      maxConnections: 1,
      connectionTimeoutMs: 10,
      observe: (event) => events.push(event),
      createPool: () => ({ connect, end: () => Promise.resolve() }),
    }),
  );
  try {
    const work = vi.fn(() => Promise.resolve());
    const running = sessions.run(() => {
      clock.mockReturnValue(20);
      return Promise.resolve(42);
    });
    const queued = sessions.run(work);
    await expect(running).resolves.toBe(42);
    await expect(queued).rejects.toMatchObject({ status: 503 });
    expect(connect).toHaveBeenCalledOnce();

    connect.mockImplementationOnce(() => {
      clock.mockReturnValue(40);
      return Promise.resolve(client);
    });
    await expect(sessions.run(work)).rejects.toMatchObject({ status: 503 });
    await sessions.close();
    expect(work).not.toHaveBeenCalled();
    expect(release.mock.calls).toEqual([[false], [true]]);
    expect(events.map((event) => event.outcome)).toEqual([
      'acquired',
      'released',
      'timeout',
      'timeout',
      'discarded',
    ]);
    expect(
      events.filter((event) => event.outcome === 'timeout').map((event) => event.waitMs),
    ).toEqual([20, 20]);
  } finally {
    clock.mockRestore();
    await sessions.close();
  }
});

it('preserves committed results and original errors when releasing a session fails', async () => {
  const release = vi
    .fn<PostgresSession['release']>(() => Promise.resolve())
    .mockRejectedValueOnce(new Error('private'))
    .mockRejectedValueOnce(new Error('private'));
  const events: PoolEvent[] = [];
  const sessions = await postgresSessions(
    'private',
    poolSettings({
      maxConnections: 1,
      observe: (event) => events.push(event),
      createPool: () => ({
        connect: () => Promise.resolve({ query: () => Promise.resolve({ rows: [] }), release }),
        end: () => Promise.reject(new Error('private')),
      }),
    }),
  );
  const write = sessions.run(async (db) => {
    await db.query('COMMIT');
    return 201;
  });
  await expect(write).resolves.toBe(201);
  const failure = new Error('conflict');
  await expect(sessions.run(() => Promise.reject(failure))).rejects.toBe(failure);
  await expect(sessions.run(() => Promise.resolve(42))).resolves.toBe(42);
  expect(release.mock.calls).toEqual([[false], [true], [false]]);
  await expect(sessions.close()).rejects.toThrow(/^PostgreSQL pool unavailable\.$/);
  expect(events.map((e) => e.outcome)).toEqual([
    'acquired',
    'release-error',
    'acquired',
    'release-error',
    'acquired',
    'released',
  ]);
  expect(JSON.stringify(events)).not.toContain('private');
});

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
it.skipIf(!bin)(
  'uses the configured pool for real backend transactions and releases every session',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'sj-pool-'));
    try {
      await withPostgres(root, bin!, async ({ url, admin }) => {
        const project = join(root, 'app');
        await mkdir(project);
        await initializeBackend(project, 'postgres');
        const dir = join(project, 'src/features/orders');
        await mkdir(dir);
        await writeFile(
          join(dir, 'orders.resource.ts'),
          `export default {
        id:'orders',
        fields:{id:{type:'uuid',primary:true}},
        operations:{list:{policy:'staff'}},
      } as const;`,
        );
        await planBackendMigration(project);
        await runBackendMigrations(project, 'apply', url);
        const { model } = await inspectBackend(project);
        vi.stubEnv('DATABASE_URL', url);
        const events: PoolEvent[] = [];
        const service = await createBackendService(project, model!, {
          authenticate: () => null,
          policies: { staff: () => false },
          postgres: {
            maxConnections: 1,
            maxWaiting: 1,
            connectionTimeoutMs: 200,
            observe: (event) => events.push(event),
          },
        });
        const pid = () =>
          service.transaction(
            async (db) =>
              (await db.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid,
          );
        const finish = gate<void>();
        let last: number;
        try {
          const original = await pid();
          expect(await pid()).toBe(original);
          const started = gate<void>();
          const slow = service.transaction(() => {
            started.resolve();
            return finish.promise;
          });
          await started.promise;
          const waiting = pid();
          await expect(pid()).rejects.toMatchObject({ status: 503 });
          await expect(waiting).rejects.toMatchObject({ status: 503 });
          finish.resolve();
          await slow;
          expect(await pid()).toBe(original);
          await expect(service.transaction((db) => db.query('SELECT 1/0'))).rejects.toThrow();
          last = await pid();
          expect(last).not.toBe(original);
          expect(await pid()).toBe(last);
          expect(events.find((e) => e.outcome === 'timeout')?.waitMs).toBeGreaterThan(0);
          expect(events.some((e) => e.outcome === 'busy')).toBe(true);
          expect(events.some((e) => e.outcome === 'discarded')).toBe(true);
          expect(JSON.stringify(events)).not.toContain(url);
        } finally {
          finish.resolve();
          await service.close();
        }
        expect(
          (await admin.query('SELECT pid FROM pg_stat_activity WHERE pid=$1', [last])).rows,
        ).toEqual([]);
      });
    } finally {
      vi.unstubAllEnvs();
      await rm(root, { recursive: true, force: true });
    }
  },
  30000,
);
