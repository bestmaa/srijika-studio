import { chromium } from '@playwright/test';
import { createHash } from 'node:crypto';
import {
  collectFrameMetrics,
  compareFrameMetrics,
  type FrameProfile,
  type FrameAdapter,
} from '../../packages/developer-engine/src/frame-metrics.ts';

const browser = await chromium.launch({ headless: true, timeout: 15000 }).catch(() => null);
if (!browser) {
  console.log(JSON.stringify({ status: 'blocked', reason: 'runtime-unavailable' }));
  process.exitCode = 1;
} else
  try {
    const page = await browser.newPage({
      offline: true,
      serviceWorkers: 'block',
      viewport: { width: 640, height: 360 },
    });
    const profile: FrameProfile = {
      scene: {
        id: 'panels',
        revision: createHash('sha256').update('eight-static-panels-v1').digest('hex'),
      },
      workload: 'idle-v1',
      device: {
        class: 'browser',
        mode: 'headless',
        model: 'local-ci',
        runtime: 'chromium-' + browser.version(),
        renderer: 'canvas2d',
        refreshHz: 60,
        width: 640,
        height: 360,
      },
      counters: ['cpuMs', 'drawCalls'],
      cycles: 2,
      warmup: 4,
      frames: 60,
    };
    const adapter: FrameAdapter = {
      load() {
        return page.evaluate(async () => {
          const canvas = document.createElement('canvas');
          canvas.width = 640;
          canvas.height = 360;
          document.body.append(canvas);
          const begin = await new Promise<number>((resolve) => requestAnimationFrame(resolve));
          canvas.dataset['last'] = String(begin);
        });
      },
      sample() {
        return page.evaluate(async () => {
          const canvas = document.querySelector('canvas')!;
          const screen = canvas.getContext('2d')!;
          const at = await new Promise<number>((resolve) => requestAnimationFrame(resolve));
          const intervalMs = at - Number(canvas.dataset['last']);
          canvas.dataset['last'] = String(at);
          const start = performance.now();
          for (let i = 0; i < 8; i++) screen.fillRect(24 + 70 * i, 32, 48, 120);
          return { intervalMs, cpuMs: performance.now() - start, drawCalls: 8 };
        });
      },
      async unload() {
        await page.evaluate(() => document.querySelector('canvas')?.remove());
        return null;
      },
    };
    const first = await collectFrameMetrics(profile, adapter);
    const repeat = await collectFrameMetrics(profile, adapter);
    const comparison = compareFrameMetrics(first, repeat, {
      p95IncreaseMs: 2,
      retainedIncreaseBytes: 0,
    });
    console.log(JSON.stringify({ first, repeat, comparison }, null, 2));
    if (comparison.status === 'blocked') process.exitCode = 1;
  } finally {
    await browser.close();
  }
