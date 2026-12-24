import { it, expect, vi } from 'vitest';
import {
  collectFrameMetrics,
  compareFrameMetrics,
  type FrameAdapter,
  type FrameProfile,
} from '../../packages/developer-engine/src/frame-metrics';
const profile: FrameProfile = {
  scene: { id: 'garden', revision: 'a'.repeat(64) },
  workload: 'idle-v1',
  device: {
    class: 'mobile',
    mode: 'emulated',
    model: 'compact',
    runtime: 'sample-1',
    renderer: 'canvas',
    refreshHz: 60,
    width: 360,
    height: 640,
  },
  counters: ['cpuMs', 'memoryBytes', 'drawCalls', 'dropped'],
  cycles: 3,
  warmup: 2,
  frames: 100,
};
const limits = { p95IncreaseMs: 1, retainedIncreaseBytes: 512 };
function fixture(stalled = false) {
  let i = 0,
    round = 0;
  const data = { loads: 0, unloads: 0 };
  const adapter: FrameAdapter = {
    load(cycle) {
      data.loads++;
      round = cycle;
      i = 0;
      return Promise.resolve();
    },
    sample() {
      const warm = i < profile.warmup;
      const stall = stalled && i >= 92;
      return Promise.resolve({
        intervalMs: warm ? 200 : stall ? 55 : 16,
        cpuMs: stall ? 30 : 7,
        gpuMs: 0,
        drawCalls: 6,
        dropped: stall ? 2 : 0,
        memoryBytes: 10000 + (stalled ? round * 1024 : 0) + i++,
      });
    },
    unload() {
      data.unloads++;
      return Promise.resolve(5000 + (stalled ? round * 1024 : 0));
    },
  };
  return { adapter, data };
}
it('captures repeated cycles and identifies inserted stalls and retained memory', async () => {
  const base = fixture(),
    candidate = fixture(true);
  const a = await collectFrameMetrics(profile, base.adapter);
  const b = await collectFrameMetrics(profile, candidate.adapter);
  expect(base.data).toEqual({ loads: 3, unloads: 3 });
  expect(b.metrics).toMatchObject({
    samples: 300,
    gpuMs: null,
    missing: ['gpuMs'],
    stalls: 30,
    frameMs: { p95: 55, median: 16 },
    dropped: 60,
    retainedBytes: 2048,
  });
  expect(a.metrics.fps).toBe(62.5);
  expect(compareFrameMetrics(a, b, limits)).toMatchObject({
    status: 'regression',
    regressions: ['frame-p95', 'retained-memory'],
    change: { gpuMs: null, p95Ms: 39, retainedBytes: 2048 },
  });
  expect(compareFrameMetrics(a, a, limits).status).toBe('within-limits');
  if (process.env['SRIJIKA_FRAME_BENCHMARK'] === '1') console.log({ a, b });
});
it('keeps missing samples unavailable and does not compare partial memory as zero', async () => {
  const { adapter } = fixture();
  adapter.unload = () => Promise.resolve(null);
  const sample = adapter.sample.bind(adapter);
  let i = 0;
  adapter.sample = async (s) => ({ ...(await sample(s)), cpuMs: i++ === 7 ? null : 1 });
  const report = await collectFrameMetrics(profile, adapter);
  expect(report.metrics.cpuMs).toBeNull();
  expect(compareFrameMetrics(report, report, limits).status).toBe('partial');
  expect((await collectFrameMetrics(profile, adapter, { required: ['gpuMs'] })).reason).toBe(
    'counter-unavailable',
  );
});
it('keeps runtime, workload and device groups separate even at identical frame rates', async () => {
  const a = await collectFrameMetrics(profile, fixture().adapter);
  for (const b of [
    { ...profile, device: { ...profile.device, width: 768 } },
    { ...profile, workload: 'other' },
    { ...profile, device: { ...profile.device, mode: 'headless' as const } },
  ]) {
    const captured = await collectFrameMetrics(b, fixture().adapter);
    expect(compareFrameMetrics(a, captured, limits).status).toBe('blocked');
  }
});
it('never substitutes emulation or missing hardware for an approved device run', async () => {
  const hardware = { ...profile, device: { ...profile.device, mode: 'physical' as const } };
  const { adapter, data } = fixture();
  expect((await collectFrameMetrics(profile, adapter, { requirePhysical: true })).reason).toBe(
    'physical-device-required',
  );
  expect((await collectFrameMetrics(hardware, adapter)).reason).toBe('hardware-consent-required');
  expect((await collectFrameMetrics(hardware, undefined, { allowHardware: true })).reason).toBe(
    'device-unavailable',
  );
  expect(data.loads).toBe(0);
  expect((await collectFrameMetrics(hardware, adapter, { allowHardware: true })).status).toBe(
    'captured',
  );
});
it('bounds the frame window, validates counters and unloads after failure', async () => {
  const { adapter, data } = fixture();
  await expect(collectFrameMetrics({ ...profile, frames: 10001 }, adapter)).rejects.toThrow();
  adapter.sample = () => Promise.resolve({ intervalMs: 1, cpuMs: -1 });
  expect((await collectFrameMetrics(profile, adapter)).reason).toBe('capture-failed');
  expect(data.unloads).toBe(1);
  const controller = new AbortController();
  const long = vi.fn(async () => {
    controller.abort();
    return new Promise<never>(() => {});
  });
  adapter.sample = long;
  const stopped = await collectFrameMetrics(profile, adapter, { signal: controller.signal });
  expect(stopped.reason).toBe('cancelled');
  expect(stopped.metrics.fps).toBeNull();
  expect(data.unloads).toBe(2);
});

it('stops when immediately resolved samples starve the deadline timer', async () => {
  const { adapter, data } = fixture();
  let clock = 0;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => clock++);
  try {
    const captured = await collectFrameMetrics(profile, adapter, { deadlineMs: 20 });
    expect(captured.reason).toBe('deadline');
    expect(data.unloads).toBe(1);
  } finally {
    now.mockRestore();
  }
});
