import type { Target } from './hosts.js';
import type { Telemetry } from './telemetry.js';

export interface Trial {
  target: Target | 'direct' | 'asgi' | 'wsgi' | 'sales' | 'transform';
  repeat: number;
  kind: 'crud' | 'gateway' | 'queue' | 'json';
  concurrency: number;
  count: number;
  elapsedNs: number;
  errors: number;
  skipped: number;
  samplesNs: number[];
  telemetry: Telemetry;
}

function metrics(trial: Trial, poolLimit: number) {
  const {
    target,
    repeat,
    kind,
    concurrency,
    count,
    elapsedNs,
    errors,
    skipped,
    telemetry: t,
  } = trial;
  const samples = [...trial.samplesNs].sort((a, b) => a - b);
  const validTime = Number.isSafeInteger(elapsedNs) && elapsedNs > 0;
  const flags = new Set(t.issues);
  if (!validTime || !samples.every((v) => Number.isSafeInteger(v) && v > 0 && v <= elapsedNs))
    flags.add('invalid-time');
  if (!count || skipped || errors || samples.length !== count) flags.add('incomplete');
  if (kind === 'crud' && (!t.db || t.db.peakConnections > poolLimit)) flags.add('pool-invalid');
  if (kind !== 'crud' && t.db) flags.add('unexpected-db');
  const valid = t.valid && flags.size === 0;
  const quantile = (p: number) => (samples[Math.ceil(p * samples.length) - 1] ?? 0) / 1e6;
  const throughput = validTime ? (samples.length * 1e9) / elapsedNs : 0;
  if (t.db?.peakConnections === poolLimit) flags.add('full-pool');
  const wait = t.db?.waitMs;
  if (
    t.db &&
    (t.db.waitMs >= t.elapsedMs * 0.2 || (t.db.peakActive === poolLimit && t.db.peakWaiting > 0))
  )
    flags.add('check-db');
  if (kind === 'queue') flags.add('provider-specific');
  return {
    target,
    repeat,
    kind,
    concurrency,
    valid,
    count,
    errors,
    skipped,
    errorPercent: count > skipped ? (errors * 100) / (count - skipped) : null,
    perSecond: throughput,
    medianMs: quantile(0.5),
    p95Ms: quantile(0.95),
    p99Ms: quantile(0.99),
    cpuPercent: t.cpuPercent,
    peakMiB: t.peakRssBytes === null ? null : t.peakRssBytes / 1048576,
    dbWaitMs: wait ?? null,
    dbPeak: t.db?.peakConnections ?? null,
    flags: [...flags].join('|'),
  };
}

export function summarize(trial: Trial, poolLimit: number, previous?: ReturnType<typeof metrics>) {
  const row = metrics(trial, poolLimit);
  if (
    row.valid &&
    previous?.valid &&
    previous.target === row.target &&
    previous.kind === row.kind &&
    previous.repeat === row.repeat &&
    previous.concurrency < row.concurrency &&
    row.perSecond <= previous.perSecond * 1.05 &&
    row.p95Ms > previous.p95Ms * 1.2
  ) {
    row.flags = [row.flags, 'saturation'].filter(Boolean).join('|');
  }
  return row;
}

export function report(trials: Trial[], poolLimit: number) {
  const prior = new Map<string, ReturnType<typeof metrics>>();
  const rows = trials.map((trial) => {
    const key = [trial.target, trial.kind, trial.repeat].join('/');
    const row = summarize(trial, poolLimit, prior.get(key));
    prior.set(key, row);
    return row;
  });
  const csv =
    [
      Object.keys(rows[0] ?? {}).join(','),
      ...rows.map((row) =>
        Object.values(row)
          .map((value) => (typeof value === 'number' ? Number(value.toFixed(5)) : value))
          .join(','),
      ),
    ].join('\n') + '\n';
  return { csv, valid: rows.length > 0 && rows.every((r) => r.valid) };
}
