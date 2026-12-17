import type { Client } from 'pg';
import { type buildHosts, type Target } from './hosts.js';
import { checkAccess, checkEmpty, crud, withHost } from './http.js';
import {
  expected,
  type IsolatedSuite,
  type IsolatedKind,
  type IsolatedResult,
  type IsolatedHost,
} from './isolated.js';
import { startTelemetry } from './telemetry.js';
import type { Trial } from './stats.js';

type Services = Awaited<ReturnType<Awaited<ReturnType<typeof buildHosts>>['setup']>>;
const targets: Target[] = ['typescript', 'rust', 'go'];
const kinds: IsolatedKind[] = ['json', 'gateway', 'queue'];
export const plan = {
  order: targets.map((_, i) => [...targets.slice(i), ...targets.slice(0, i)]),
  concurrency: [1, 4, 16],
  warmCycles: 32,
  cycles: 256,
  isolatedBatch: 256,
  batches: { json: 1, gateway: 2, queue: 16 },
};

export function mismatches(kind: IsolatedKind, result: IsolatedResult) {
  return result.results.reduce(
    (errors, value, i) => errors + Number(value !== expected(kind, i)),
    0,
  );
}
async function warm(worker: IsolatedHost, kind: IsolatedKind, level: number) {
  if (mismatches(kind, await worker.run(kind, level, plan.warmCycles)))
    throw new Error(kind + ' response mismatch.');
}
async function validate(services: Services, suite: IsolatedSuite, cpus: string) {
  for (const target of targets) {
    await services.reset();
    await withHost(services.hosts[target], cpus, (_, url) => checkAccess(url, services));
    const worker = await suite.start(target, cpus);
    try {
      for (const kind of kinds)
        for (const level of plan.concurrency) await warm(worker, kind, level);
    } finally {
      await worker.close();
    }
  }
}

async function batch(worker: IsolatedHost, kind: IsolatedKind, level: number) {
  const samplesNs: number[] = [];
  let elapsedNs = 0;
  let errors = 0;
  for (let i = 0; i < plan.batches[kind]; i++) {
    const result = await worker.run(kind, level, plan.isolatedBatch);
    errors += mismatches(kind, result);
    elapsedNs += result.elapsedNs;
    samplesNs.push(...result.samplesNs);
  }
  return {
    count: plan.isolatedBatch * plan.batches[kind],
    samplesNs,
    elapsedNs,
    errors,
    skipped: 0,
  };
}

export async function measure(services: Services, suite: IsolatedSuite, cpus: string, db: Client) {
  await validate(services, suite, cpus);
  const trials: Trial[] = [];
  const cold: { target: Target; repeat: number; startupMs: number; firstReadMs: number }[] = [];
  for (const [index, order] of plan.order.entries()) {
    const repeat = index + 1;
    for (const target of order) {
      await services.reset();
      await withHost(services.hosts[target], cpus, async (pid, url, startupMs) => {
        cold.push({ target, repeat, startupMs, firstReadMs: await checkEmpty(url, services) });
        for (const concurrency of plan.concurrency) {
          if ((await crud(url, services, concurrency, plan.warmCycles)).errors)
            throw new Error('CRUD warmup failed.');
          const sampler = await startTelemetry(pid, db);
          const result = await crud(url, services, concurrency, plan.cycles).finally(() =>
            sampler.stop(),
          );
          trials.push({
            target,
            repeat,
            kind: 'crud',
            concurrency,
            count: plan.cycles * 4,
            ...result,
            telemetry: await sampler.stop(),
          });
          if (result.errors) break;
          await checkEmpty(url, services);
        }
      });
      const worker = await suite.start(target, cpus);
      try {
        for (const kind of kinds) {
          for (const concurrency of plan.concurrency) {
            await warm(worker, kind, concurrency);
            const sampler = await startTelemetry(worker.pid);
            const result = await batch(worker, kind, concurrency).finally(() => sampler.stop());
            trials.push({
              target,
              repeat,
              kind,
              concurrency,
              ...result,
              telemetry: await sampler.stop(),
            });
          }
        }
      } finally {
        await worker.close();
      }
    }
  }
  return { cold, trials };
}
