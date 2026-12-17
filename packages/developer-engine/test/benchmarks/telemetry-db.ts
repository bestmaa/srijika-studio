import type { Client } from 'pg';

export interface DatabaseTelemetry {
  samples: number;
  peakConnections: number;
  peakActive: number;
  peakWaiting: number;
  waitMs: number;
  waitByTypeMs: Record<string, number>;
}

interface Snapshot {
  connections: number;
  active: number;
  hidden: boolean;
  waits: string[];
}

// Use a dedicated autocommit connection. Never select query text or client details.
const observation = {
  text: `SELECT count(*)::int AS connections,
    (count(*) FILTER (WHERE state='active'))::int AS active,
    (NOT pg_has_role(current_user, 'pg_read_all_stats', 'USAGE') OR
      current_setting('track_activities') <> 'on' OR
      count(*) FILTER (WHERE state IS NULL OR state='disabled') > 0) AS hidden,
    COALESCE(array_agg(wait_event_type::text)
      FILTER (WHERE state='active' AND wait_event_type <> 'Client'), '{}') AS waits
    FROM pg_catalog.pg_stat_activity
    WHERE datname=current_database() AND usename='orders_runtime'
      AND backend_type='client backend' AND pid<>pg_backend_pid()`,
  query_timeout: 1000,
};

export function databaseSampler(client: Client, issues: Set<string>) {
  const report: DatabaseTelemetry = {
    samples: 0,
    peakConnections: 0,
    peakActive: 0,
    peakWaiting: 0,
    waitMs: 0,
    waitByTypeMs: {},
  };
  const totals = new Map<string, number>();
  let pending: Promise<void> | undefined;
  let previous: { time: number; waits: string[] } | undefined;
  let boundary = 0;
  let closed = false;

  // A sample represents the time up to the midpoint with the next one. Concurrent
  // waiters each contribute connection-ms, so the sum can exceed phase duration.
  function extend(to: number) {
    for (const type of previous?.waits ?? [])
      totals.set(type, (totals.get(type) ?? 0) + (to - boundary));
    boundary = to;
  }

  async function observe(started: number) {
    const first = performance.now();
    const {
      rows: [row],
    } = await client.query<Snapshot>(observation);
    if (closed) return;
    if (!row || row.hidden) {
      issues.add('database-activity-hidden');
      return;
    }
    const time = (first + performance.now()) / 2 - started;
    if (previous) extend((previous.time + time) / 2);
    previous = { time, waits: row.waits };
    report.samples++;
    report.peakConnections = Math.max(report.peakConnections, row.connections);
    report.peakActive = Math.max(report.peakActive, row.active);
    report.peakWaiting = Math.max(report.peakWaiting, row.waits.length);
  }
  return {
    sample(started: number) {
      if (!pending && !closed)
        pending = observe(started)
          .catch(() => {
            if (!closed) issues.add('database-sample-failed');
          })
          .finally(() => {
            pending = undefined;
          });
    },
    async finish(elapsedMs: number) {
      closed = true;
      await pending;
      if (report.samples < 2) issues.add('insufficient-database-samples');
      else if (!report.peakConnections) issues.add('no-runtime-connections');
      extend(elapsedMs);
      report.waitByTypeMs = Object.fromEntries(totals);
      report.waitMs = Array.from(totals.values()).reduce((a, b) => a + b, 0);
      return report;
    },
  };
}
