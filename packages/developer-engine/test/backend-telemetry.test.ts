import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from 'pg';
import { expect, it, onTestFinished } from 'vitest';
import { databaseSampler } from './benchmarks/telemetry-db.js';
import { startTelemetry } from './benchmarks/telemetry.js';
import { withPostgres } from './rust-postgres.js';

const linux = process.platform === 'linux';
const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];

it('rejects invalid PIDs and marks unavailable counters explicitly', async () => {
  await expect(startTelemetry(-1)).rejects.toThrow('process ID');
  const phase = await startTelemetry(2147483647);
  const result = await phase.stop();
  expect(result).toMatchObject({
    valid: false,
    processSamples: 0,
    peakRssBytes: null,
    cpuMs: null,
    cpuPercent: null,
    db: null,
  });
  expect(result.issues).toContain('process-unavailable');
});

it.runIf(linux)(
  'measures only the selected Linux process and freezes a phase before exit',
  async () => {
    const child = spawn(
      process.execPath,
      [
        '-e',
        `
    process.title='orders ) work';
    process.stdin.once('data',()=>{
      const start=process.cpuUsage();
      global.data=Buffer.alloc(8*1024*1024,1);
      while(process.cpuUsage(start).user<40000){}
      process.stdout.write('done');
    });
    setInterval(()=>{},1000);
    process.stdout.write('ready');
  `,
      ],
      { env: {}, timeout: 12000 },
    );
    onTestFinished(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill();
    });
    await once(child.stdout, 'data');
    const phase = await startTelemetry(child.pid!);
    child.stdin.write('load');
    await once(child.stdout, 'data');
    await sleep(75);
    const result = await phase.stop();
    expect(result).toMatchObject({ valid: true, issues: [], db: null, sampleIntervalMs: 10 });
    expect(result.tickHz).toBeGreaterThan(0);
    expect(result.cpuMs).toBeGreaterThan(0);
    expect(result.cpuPercent).toBeCloseTo((result.cpuMs! * 100) / result.elapsedMs);
    expect(result.peakRssBytes).toBeGreaterThan(8 * 1024 * 1024);
    expect(result.processSamples).toBeGreaterThanOrEqual(3);
    const next = await startTelemetry(child.pid!);
    child.kill();
    await once(child, 'exit');
    expect(await next.stop()).toMatchObject({ valid: false, cpuMs: null });
    expect(await phase.stop()).toBe(result);
  },
  15000,
);

async function phase(observer: Client) {
  const timer = await startTelemetry(process.pid, observer);
  await sleep(200);
  return timer.stop();
}

async function waitForLock(db: Client) {
  for (let i = 0; i < 100; i++) {
    const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname=current_database() AND wait_event_type='Lock' AND state='active'`);
    if (rows[0]?.n === 3) return;
    await sleep(10);
  }
  throw new Error('The disposable clients did not enter the lock wait.');
}

it.runIf(linux && !!bin)(
  'counts concurrent database waits only within the phase, role and database',
  async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'orders-telemetry-')));
    onTestFinished(() => rm(dir, { recursive: true, force: true }));
    await withPostgres(dir, bin!, async ({ admin, reader, runtime }) => {
      const empty = await phase(admin);
      expect(empty.valid).toBe(false);
      expect(empty.issues).toContain('no-runtime-connections');
      const other = new URL(runtime);
      other.pathname = '/template1';
      const clients = [runtime, runtime, reader, runtime, other.href].map(
        (connectionString) => new Client({ connectionString }),
      );
      try {
        await Promise.all(clients.map((client) => client.connect()));
        await admin.query('SELECT pg_advisory_lock(7953)');
        const waiting = clients
          .slice(0, 3)
          .map((client) => client.query('SELECT pg_advisory_lock_shared(7953)'));
        try {
          await waitForLock(admin);
          const pending = databaseSampler(admin, new Set());
          pending.sample(performance.now());
          expect(await pending.finish(0)).toMatchObject({ samples: 0, peakWaiting: 0, waitMs: 0 });
          const report = await phase(admin);
          expect(report).toMatchObject({
            valid: true,
            issues: [],
            db: { peakConnections: 3, peakActive: 2, peakWaiting: 2 },
          });
          expect(report.db?.samples).toBeGreaterThanOrEqual(2);
          expect(report.db?.waitByTypeMs['Lock']).toBeCloseTo(2 * report.elapsedMs);
          expect(report.db?.waitMs).toBeCloseTo(2 * report.elapsedMs);
        } finally {
          await admin.query('SELECT pg_advisory_unlock(7953)');
          await Promise.all(waiting);
        }
        await clients[0]!.query('BEGIN');
        const idle = await phase(admin);
        expect(idle).toMatchObject({
          valid: true,
          db: { peakConnections: 3, peakActive: 0, peakWaiting: 0, waitMs: 0, waitByTypeMs: {} },
        });
        const insufficient = await (await startTelemetry(process.pid, admin)).stop();
        expect(insufficient.valid).toBe(false);
        expect(insufficient.issues).toContain('insufficient-database-samples');
        const restricted = await phase(clients[2]!);
        expect(restricted.valid).toBe(false);
        expect(restricted.issues).toContain('database-activity-hidden');
        expect(JSON.stringify(restricted)).not.toContain(runtime);
        const disconnected = clients.pop()!;
        await disconnected.end();
        const unavailable = await phase(disconnected);
        expect(unavailable.valid).toBe(false);
        expect(unavailable.issues).toContain('database-sample-failed');
      } finally {
        await Promise.all(clients.map((client) => client.end()));
      }
    });
  },
  60000,
);
