# Compare frame samples on the same device class

This optional host API accepts a trusted adapter. It sends no samples to a service. Use a short, nonidentifying device class and workload name. Leave account names, raw input, serial numbers, credentials and scene data out of the report.

## Capture

Import `collectFrameMetrics` and `compareFrameMetrics` from `@srijika/mcp-server`. Use the scene ID and revision from the [scene profile](SCENE-PROFILE.md). For a [recorded simulation](SIMULATION_REPLAY.md), use its fixed fixture revision as the workload. Capture time on the renderer side so replay validation time stays separate.

```ts
const baseline = await collectFrameMetrics(
  {
    scene: { id: scene.id, revision: scene.revision },
    workload: replay.fixtureRevision,
    device: {
      class: 'desktop',
      mode: 'physical',
      model: 'lab-class-b',
      runtime: 'runtime-1.4',
      renderer: 'renderer-2.1',
      refreshHz: 60,
      width: 1280,
      height: 720,
    },
    counters: ['cpuMs', 'drawCalls', 'memoryBytes'],
    cycles: 3,
    warmup: 20,
    frames: 240,
  },
  adapter,
  { allowHardware: consent, requirePhysical: true, required: ['cpuMs'] },
);
const comparison = compareFrameMetrics(baseline, candidate, {
  p95IncreaseMs: 2,
  retainedIncreaseBytes: 1048576,
});
```

The host supplies `consent`, the second capture and the adapter. Record raw observations for the same workload before and after a change. Use a fresh baseline on a runtime, resolution, renderer, device mode or scene revision change. Compare only actual reports from a trusted harness. Profile labels are supplied by the host and do not attest the hardware.

- `load(cycle, signal)` initializes a fresh scene. `sample(signal)` waits for a frame and reports `intervalMs` plus available counters. Report CPU and GPU times in milliseconds, live bytes, draw calls and actual dropped frames per interval. Unsupported counters stay absent. One missing sample makes its whole series unavailable.
- `unload(cycle, signal)` releases resources and returns observed bytes after unload, or null. Measure the same memory domain every time. Retention is the last minus the first reading after unload. A missing reading or a single cycle cannot establish a retention trend.
- Limit a run to 32 cycles, 1,000 warm-up frames per cycle, 2 to 10,000 measured frames per cycle and 12,000 total frames. Default timeout is 60 seconds, maximum five minutes. The host gives cleanup one additional second. A trusted adapter must cooperate with cancellation and clean up its own device sessions.
- Quantiles use nearest rank. FPS is total frames divided by total sampled seconds. Stalls exceed two refresh intervals. A stall is not a measured count of dropped frames. `collectorUs` times host validation and buffering only. It excludes transport, sampling, summary calculation and the renderer itself.
- Missing hardware, absent required counters, cancellation and incompatible profiles block comparisons. A missing memory trend makes an otherwise successful timing comparison partial. A known timing regression remains visible with incomplete memory.

## Reproduce

| Environment      | Setup                                                                                                                                                                                                           | Observed coverage                                                           |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Headless browser | Run `node --experimental-strip-types scripts/frame-capture/run.mts` with the workspace browser installed. Two load cycles, four warm-ups and 60 samples each, eight Canvas 2D fill calls per frame, 640 by 360. | Chromium 151.0.7922.34 on Linux. GPU, memory and drop counters unavailable. |
| Desktop          | Use the hardware example with a trusted renderer callback and a fixed refresh rate, power profile and window size.                                                                                              | No physical device measured. A missing adapter returns a blocked result.    |
| Mobile           | Run the same fixed scene on an approved device, record thermal state separately and repeat after cooldown. For constrained synthetic coverage run the unit fixture at 360 by 640.                               | Emulation only. A required physical run cannot pass through emulation.      |

The two headless captures measured a median interval of 16.7 ms with p95 of 16.8 and 16.7 ms. Collector medians were 6.52 and 9.02 microseconds per sample. These results include browser scheduling noise, callback timing and timer precision. The browser counts eight submitted Canvas calls and cannot measure native GPU submissions. The comparison was partial.

Run `SRIJIKA_FRAME_BENCHMARK=1 pnpm exec vitest run tests/unit/frame-metrics.unit.test.ts` for a deterministic regression. Across 300 frames the fixture inserted 30 stalls and 60 drops, raising p95 by 39 ms and retained memory by 2,048 bytes. The 1 ms and 512 byte thresholds flagged both. The GPU change remained null.
