import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import type { Client } from 'pg';
import { databaseSampler, type DatabaseTelemetry } from './telemetry-db.js';

const sampleIntervalMs = 10;

export interface Telemetry {
  valid: boolean;
  issues: string[];
  elapsedMs: number;
  cpuMs: number | null;
  cpuPercent: number | null;
  peakRssBytes: number | null;
  processSamples: number;
  tickHz: number | null;
  sampleIntervalMs: typeof sampleIntervalMs;
  db: DatabaseTelemetry | null;
}

async function unit(key: string) {
  if (process.platform !== 'linux') return null;
  const options = { env: { LC_ALL: 'C' }, timeout: 2000 };
  const value = await promisify(execFile)('/usr/bin/getconf', [key], options).then(
    ({ stdout }) => Number(stdout),
    () => null,
  );
  return value && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function readProcess(pid: number) {
  if (process.platform !== 'linux') return;
  try {
    const text = readFileSync('/proc/' + pid + '/stat', 'ascii');
    // The command can contain parentheses and spaces. Field 3 is the process state.
    const fields = text.slice(text.lastIndexOf(') ') + 2).split(' ');
    const ticks = Number(fields[11]) + Number(fields[12]);
    const start = Number(fields[19]);
    const pages = Number(fields[21]);
    if (
      fields[0] === 'Z' ||
      fields[0] === 'X' ||
      ![ticks, start, pages].every(Number.isSafeInteger) ||
      pages <= 0
    )
      return;
    return { ticks, start, pages };
  } catch {
    return;
  }
}

export async function startTelemetry(
  pid: number,
  db?: Client,
): Promise<{ stop(): Promise<Telemetry> }> {
  if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('Expected a positive process ID.');
  const [tickHz, pageBytes] = await Promise.all([unit('CLK_TCK'), unit('PAGESIZE')]);
  const issues = new Set<string>();
  if (!tickHz || !pageBytes) issues.add('linux-units-unavailable');
  const database = db && databaseSampler(db, issues);
  let first: ReturnType<typeof readProcess>;
  let last: ReturnType<typeof readProcess>;
  let processSamples = 0;
  let peakRssBytes: number | null = null;

  function sample() {
    const entry = readProcess(pid);
    if (!entry) {
      issues.add('process-unavailable');
      last = undefined;
      return;
    }
    if (first && (first.start !== entry.start || entry.ticks < first.ticks)) {
      issues.add('process-changed');
      last = undefined;
      return;
    }
    first ??= entry;
    last = entry;
    processSamples++;
    if (pageBytes) peakRssBytes = Math.max(peakRssBytes ?? 0, entry.pages * pageBytes);
  }
  const started = performance.now();
  sample();
  const timer = setInterval(() => {
    sample();
    database?.sample(started);
  }, sampleIntervalMs);
  timer.unref();
  async function finish(): Promise<Telemetry> {
    clearInterval(timer);
    sample();
    const elapsedMs = performance.now() - started;
    const result = database ? await database.finish(elapsedMs) : null;
    if (tickHz && elapsedMs < 1000 / tickHz) issues.add('short-cpu-window');
    const cpuMs = tickHz && first && last ? ((last.ticks - first.ticks) * 1000) / tickHz : null;
    const cpuPercent = cpuMs !== null && elapsedMs > 0 ? (cpuMs * 100) / elapsedMs : null;
    return {
      valid: issues.size === 0,
      issues: [...issues],
      elapsedMs,
      cpuMs,
      cpuPercent,
      peakRssBytes,
      processSamples,
      tickHz,
      sampleIntervalMs,
      db: result,
    };
  }
  let done: Promise<Telemetry> | undefined;
  return { stop: () => (done ??= finish()) };
}
