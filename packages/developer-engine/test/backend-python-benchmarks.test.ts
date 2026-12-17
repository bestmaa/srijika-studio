import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { command } from './benchmarks/environment.js';
import { directResult, jobs } from './benchmarks/python-jobs.js';
import { profilePlan } from './benchmarks/python-measure.js';
import { withLines } from './benchmarks/python-process.js';
import { projects } from './benchmarks/python-project.js';
import { report, type Trial } from './benchmarks/stats.js';

it('keeps direct, network and worker profiles separate at the same lane counts', () => {
  const plan = profilePlan(false);
  expect(plan.levels).toEqual([1, 4, 16]);
  expect(plan.cycles).toBe(256);
  expect(plan.orders).toHaveLength(3);
  for (const order of plan.orders) {
    expect(order.slice(0, 3).sort()).toEqual(['asgi', 'direct', 'wsgi']);
    expect(order.slice(3).sort()).toEqual(['sales', 'transform']);
  }
  expect(plan.orders.map((row) => row[0])).toEqual(['direct', 'asgi', 'wsgi']);
  expect(profilePlan(true).smoke).toBe(true);
});

it('rejects impossible timings and counts skipped operations and invalid replies', async () => {
  const trial = { elapsedNs: 10, samplesNs: [3, 4], errors: 1 };
  expect(directResult(trial, 4).skipped).toBe(1);
  expect(() => directResult({ ...trial, errors: -1 }, 4)).toThrow();
  expect(() => directResult({ ...trial, samplesNs: [11] }, 4)).toThrow();
  expect(() => directResult(trial, 2)).toThrow();
  for (const queued of [true, false]) {
    const wrong = await jobs(
      () => Promise.resolve({ id: 'mismatch', output: { hash: 2276800072 } }),
      queued,
      4,
      16,
    );
    expect(wrong).toMatchObject({ samplesNs: [], errors: 4, skipped: 12 });
  }
});

const selected = process.env['SRIJIKA_TEST_PYTHON'];
const python = selected === '1' ? 'python3' : selected;

it.runIf(!!python)(
  'validates generated direct operations and both real Python worker protocols',
  async () => {
    const work = await realpath(await mkdtemp(join(tmpdir(), 'python-measure-')));
    try {
      const executable = await command(
        python!,
        '-I',
        '-S',
        '-B',
        '-c',
        'import sys; print(sys.executable)',
      );
      const project = await projects(work, executable);
      const scripts = fileURLToPath(
        new URL('../../../examples/backend-bench/python/', import.meta.url),
      );
      const direct = project.host('direct', 4, '');
      const memory = `import sys
from pathlib import Path
root = Path.cwd()
sys.path[:0] = [sys.argv[1], str(root / "src"), str(root / ".srijika/generated/backend/python")]
from direct import run
from srijika_service import create_service
run(create_service(), 4)`;
      await withLines(
        { ...direct, args: ['-I', '-S', '-B', '-c', memory, scripts] },
        null,
        async (_, __, send) => {
          expect(await send(-1)).toHaveProperty('first');
          const result = directResult(await send(16), 64);
          expect(result.samplesNs).toHaveLength(64);
          expect(result.errors).toBe(0);
          expect(await send(0)).toHaveProperty('first');
        },
      );
      for (const profile of ['sales', 'transform'] as const) {
        const worker = project.host(profile, 4, '');
        expect(Object.keys(worker.env)).toEqual(['PATH']);
        await withLines(worker, null, async (_, __, send) => {
          const result = await jobs(send, profile === 'sales', 4, 16);
          expect(result.samplesNs).toHaveLength(16);
          expect(result).toMatchObject({ errors: 0, skipped: 0 });
        });
      }
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  },
  60000,
);
it('replays the published first and warm Python measurements against the full load plan', async () => {
  const read = (name: string) =>
    readFile(
      new URL('../../../examples/backend-bench/python/results/' + name, import.meta.url),
      'utf8',
    );
  const [meta, raw, first, warm] = await Promise.all([
    read('metadata.json'),
    read('trials.jsonl'),
    read('first.csv'),
    read('warm.csv'),
  ]);
  const plan = profilePlan(false);
  const data = JSON.parse(meta) as {
    coldStarts: {
      target: string;
      repeat: number;
      concurrency: number;
      startupMs: number;
      firstOperationMs: number;
    }[];
  };
  expect(data).toMatchObject({ valid: true, plan, poolLimit: 8, processesPerTarget: 1 });
  const expected = plan.orders.flatMap((order, i) =>
    order.flatMap((target) =>
      plan.levels.map((concurrency) => ({ target, repeat: i + 1, concurrency })),
    ),
  );
  expect(data.coldStarts).toHaveLength(expected.length);
  data.coldStarts.forEach((row, i) => {
    expect(row).toMatchObject(expected[i]!);
    expect(row.startupMs).toBeGreaterThan(0);
    expect(row.firstOperationMs).toBeGreaterThan(0);
  });
  const trials = raw
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Trial & { phase: string });
  expect(trials).toHaveLength(2 * expected.length);
  for (const [phase, csv] of [
    ['cold', first],
    ['warm', warm],
  ] as const) {
    const rows = trials.filter((row) => row.phase === phase);
    expect(rows).toHaveLength(expected.length);
    rows.forEach((row, i) => {
      const target = expected[i]!.target;
      const load =
        target === 'sales'
          ? { kind: 'queue', count: plan.sales }
          : target === 'transform'
            ? { kind: 'json', count: plan.transform }
            : { kind: 'crud', count: 4 * plan.cycles };
      expect(row).toMatchObject({ ...expected[i], ...load });
    });
    const result = report(rows, 8);
    expect(result.valid).toBe(true);
    expect(result.csv).toBe(csv.replaceAll('\r\n', '\n'));
  }
});
