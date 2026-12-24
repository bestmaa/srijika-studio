export type FrameCounter = 'cpuMs' | 'gpuMs' | 'drawCalls' | 'memoryBytes' | 'dropped';
export interface FrameProfile {
  scene: { id: string; revision: string };
  workload: string;
  device: {
    class: 'browser' | 'desktop' | 'mobile';
    model: string;
    mode: 'headless' | 'emulated' | 'physical';
    runtime: string;
    renderer: string;
    refreshHz: number;
    width: number;
    height: number;
  };
  counters: readonly FrameCounter[];
  cycles: number;
  warmup: number;
  frames: number;
}
export interface FrameSample {
  intervalMs: number;
  cpuMs?: number | null;
  gpuMs?: number | null;
  drawCalls?: number | null;
  dropped?: number | null;
  memoryBytes?: number | null;
}
export interface FrameLimits {
  requirePhysical?: boolean;
  allowHardware?: boolean;
  required?: readonly FrameCounter[];
  deadlineMs?: number;
  signal?: AbortSignal;
}
export interface FrameAdapter {
  load(cycle: number, signal: AbortSignal): Promise<void>;
  sample(signal: AbortSignal): Promise<FrameSample>;
  unload(cycle: number, signal: AbortSignal): Promise<number | null>;
}
const fields = ['cpuMs', 'gpuMs', 'drawCalls', 'memoryBytes', 'dropped'] as const;
const invalid = () =>
  new Error(
    'Choose a valid versioned scene, device profile, counter set and bounded sample window.',
  );
function names(keys: readonly FrameCounter[]) {
  const array: boolean = Array.isArray(keys);
  if (
    !array ||
    keys.length > fields.length ||
    new Set(keys).size !== keys.length ||
    !keys.every((k) => fields.includes(k))
  )
    throw invalid();
  return [...keys].sort();
}
function whole(n: number, min: number, max: number) {
  if (!Number.isSafeInteger(n) || n < min || n > max) throw invalid();
  return n;
}
function clean(text: string) {
  if (typeof text !== 'string' || !/^[a-z\d][a-z\d.+_-]{0,79}$/i.test(text)) throw invalid();
  return text;
}
function normalize(profile: FrameProfile) {
  const d = profile.device;
  if (
    !['browser', 'desktop', 'mobile'].includes(d.class) ||
    !['headless', 'emulated', 'physical'].includes(d.mode) ||
    !/^[a-z][a-z0-9_-]{0,63}$/.test(profile.scene.id) ||
    !/^[a-f0-9]{64}$/.test(profile.scene.revision) ||
    profile.cycles * (profile.frames + profile.warmup) > 12000
  )
    throw invalid();
  return {
    scene: { id: clean(profile.scene.id), revision: clean(profile.scene.revision) },
    workload: clean(profile.workload),
    device: {
      class: d.class,
      mode: d.mode,
      model: clean(d.model),
      runtime: clean(d.runtime),
      renderer: clean(d.renderer),
      refreshHz: whole(d.refreshHz, 1, 1000),
      width: whole(d.width, 1, 32768),
      height: whole(d.height, 1, 32768),
    },
    counters: names(profile.counters),
    cycles: whole(profile.cycles, 1, 32),
    warmup: whole(profile.warmup, 0, 1000),
    frames: whole(profile.frames, 2, 10000),
  };
}
function distribution(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const quantile = (q: number) => sorted[Math.ceil(q * sorted.length) - 1]!;
  return {
    count: sorted.length,
    median: quantile(0.5),
    p95: quantile(0.95),
    p99: quantile(0.99),
    maximum: sorted.at(-1)!,
  };
}
function summarize(
  rows: FrameSample[],
  off: (number | null)[],
  profile: FrameProfile,
  overhead: number[],
) {
  function read(key: FrameCounter) {
    const values = rows.map((r) => r[key]).filter((v): v is number => v != null);
    return values.length === rows.length && values.length ? values : null;
  }
  const ms = rows.map((r) => r.intervalMs),
    dropped = read('dropped'),
    memory = read('memoryBytes');
  const all = off.length === profile.cycles && off.every((v): v is number => v !== null);
  const missing = fields.filter((f) => !read(f));
  const total = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
  return {
    samples: rows.length,
    missing,
    frameMs: distribution(ms),
    fps: rows.length ? (1000 * rows.length) / total(ms) : null,
    cpuMs: distribution(read('cpuMs') ?? []),
    gpuMs: distribution(read('gpuMs') ?? []),
    drawCalls: distribution(read('drawCalls') ?? []),
    dropped: dropped ? total(dropped) : null,
    stalls: rows.length ? ms.filter((n) => n > 2000 / profile.device.refreshHz).length : null,
    memoryBytes: memory
      ? {
          first: memory[0]!,
          last: memory.at(-1)!,
          peak: Math.max(...memory),
          growth: memory.at(-1)! - memory[0]!,
        }
      : null,
    afterUnloadBytes: off,
    retainedBytes: all && off.length >= 2 ? off.at(-1)! - off[0]! : null,
    collectorUs: distribution(overhead),
  };
}

function sampleOf(row: FrameSample, counters: readonly FrameCounter[]) {
  if (!Number.isFinite(row.intervalMs) || row.intervalMs <= 0 || row.intervalMs > 60000)
    throw invalid();
  const sample: FrameSample = { intervalMs: row.intervalMs };
  for (const key of fields) {
    const v = row[key];
    if (v == null || !counters.includes(key)) {
      sample[key] = null;
      continue;
    }
    if (!Number.isFinite(v) || v < 0) throw invalid();
    sample[key] =
      key === 'cpuMs' || key === 'gpuMs'
        ? duration(v)
        : whole(v, 0, key === 'memoryBytes' ? Number.MAX_SAFE_INTEGER : 100000000);
  }
  return sample;
}
function duration(n: number) {
  if (n > 60000) throw invalid();
  return n;
}

export async function collectFrameMetrics(
  input: FrameProfile,
  adapter: FrameAdapter | undefined,
  options: FrameLimits = {},
) {
  const profile = normalize(input),
    required = names(options.required ?? []);
  const rows: FrameSample[] = [],
    off: (number | null)[] = [],
    overhead: number[] = [];
  const end = (blocked: string | null) => {
    const metrics = summarize(rows, off, profile, overhead);
    const missing = required.some((name) => metrics.missing.includes(name));
    const reason = blocked ?? (missing ? 'counter-unavailable' : null);
    return {
      version: 1 as const,
      profile,
      required,
      status: reason ? ('blocked' as const) : ('captured' as const),
      reason,
      metrics,
    };
  };
  if (options.requirePhysical && profile.device.mode !== 'physical')
    return end('physical-device-required');
  if (profile.device.mode === 'physical' && options.allowHardware !== true)
    return end('hardware-consent-required');
  if (!adapter) return end('device-unavailable');
  const span = whole(options.deadlineMs ?? 60000, 1, 300000);
  const deadline = performance.now() + span;
  const timeout = AbortSignal.timeout(span);
  function expired() {
    return timeout.aborted || performance.now() >= deadline;
  }
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  async function bounded<T>(task: () => Promise<T>, control = signal) {
    const limit = control === signal ? deadline : performance.now() + 1000;
    if (performance.now() >= limit) throw new Error('Capture limit.');
    control.throwIfAborted();
    let abort: () => void;
    const expiry = new Promise<never>((_, reject) => {
      abort = () => reject(new Error('Capture stopped.'));
      control.addEventListener('abort', abort, { once: true });
    });
    try {
      const result = await Promise.race([task(), expiry]);
      if (performance.now() >= limit) throw new Error('Capture limit.');
      return result;
    } finally {
      control.removeEventListener('abort', abort!);
    }
  }
  try {
    for (let cycle = 0; cycle < profile.cycles; cycle++) {
      signal.throwIfAborted();
      try {
        await bounded(() => adapter.load(cycle, signal));
        for (let i = 0; i < profile.warmup + profile.frames; i++) {
          const row = await bounded(() => adapter.sample(signal));
          const start = performance.now();
          const sample = sampleOf(row, profile.counters);
          if (i >= profile.warmup) {
            rows.push(sample);
            overhead.push((performance.now() - start) * 1000);
          }
        }
      } finally {
        const cleanup = AbortSignal.timeout(1000);
        const value = await bounded(() => adapter.unload(cycle, cleanup), cleanup);
        off.push(
          value == null || !profile.counters.includes('memoryBytes')
            ? null
            : whole(value, 0, Number.MAX_SAFE_INTEGER),
        );
      }
    }
    signal.throwIfAborted();
    return end(expired() ? 'deadline' : null);
  } catch {
    return end(expired() ? 'deadline' : signal.aborted ? 'cancelled' : 'capture-failed');
  }
}
export type FrameReport = Awaited<ReturnType<typeof collectFrameMetrics>>;

export function compareFrameMetrics(
  before: FrameReport,
  after: FrameReport,
  limits: { p95IncreaseMs: number; retainedIncreaseBytes: number },
) {
  if (!Number.isFinite(limits.p95IncreaseMs) || limits.p95IncreaseMs < 0) throw invalid();
  whole(limits.retainedIncreaseBytes, 0, Number.MAX_SAFE_INTEGER);
  function comparable(report: FrameReport) {
    const profile = normalize(report.profile);
    return (
      report.version === 1 &&
      report.status === 'captured' &&
      !report.reason &&
      report.metrics.samples === profile.frames * profile.cycles &&
      report.metrics.frameMs?.count === report.metrics.samples &&
      Number.isFinite(report.metrics.frameMs.p95) &&
      !report.required.some((name) => report.metrics.missing.includes(name))
    );
  }
  if (
    !comparable(before) ||
    !comparable(after) ||
    JSON.stringify(normalize(before.profile)) !== JSON.stringify(normalize(after.profile)) ||
    JSON.stringify(names(before.required)) !== JSON.stringify(names(after.required))
  )
    return { status: 'blocked' as const, reason: 'incomplete-or-different-profile' as const };
  const a = before.metrics,
    b = after.metrics;
  const diff = (x: number | null | undefined, y: number | null | undefined) =>
    x == null || y == null ? null : y - x;
  const change = {
    medianMs: b.frameMs!.median - a.frameMs!.median,
    p95Ms: b.frameMs!.p95 - a.frameMs!.p95,
    p99Ms: b.frameMs!.p99 - a.frameMs!.p99,
    retainedBytes: diff(a.retainedBytes, b.retainedBytes),
    peakBytes: diff(a.memoryBytes?.peak, b.memoryBytes?.peak),
    cpuMs: diff(a.cpuMs?.p95, b.cpuMs?.p95),
    gpuMs: diff(a.gpuMs?.p95, b.gpuMs?.p95),
    dropped: diff(a.dropped, b.dropped),
    drawCalls: diff(a.drawCalls?.p95, b.drawCalls?.p95),
  };
  const regressions: string[] = [];
  if (change.p95Ms > limits.p95IncreaseMs) regressions.push('frame-p95');
  if (change.retainedBytes !== null && change.retainedBytes > limits.retainedIncreaseBytes)
    regressions.push('retained-memory');
  const incomplete = change.retainedBytes === null;
  return {
    status: regressions.length
      ? ('regression' as const)
      : incomplete
        ? ('partial' as const)
        : ('within-limits' as const),
    change,
    regressions,
  };
}
