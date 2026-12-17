import type { Client } from 'pg';
import type { Host } from './hosts.js';
import { checkAccess, checkEmpty, crud, withHost } from './http.js';
import { directResult, jobs, type Sample } from './python-jobs.js';
import { withLines } from './python-process.js';
import type { Profile, projects } from './python-project.js';
import type { Trial } from './stats.js';
import { startTelemetry } from './telemetry.js';

export interface Source {
  pid: number;
  startupMs: number;
  first(): Promise<number>;
  validate(): Promise<void>;
  batch(count: number): Promise<Sample>;
}
type Project = Awaited<ReturnType<typeof projects>>;

export function profilePlan(smoke: boolean) {
  const data: Profile[] = ['direct', 'asgi', 'wsgi'];
  const workers: Profile[] = ['sales', 'transform'];
  const rotate = (i: number) => [
    ...data.slice(i),
    ...data.slice(0, i),
    ...(i % 2 ? [...workers].reverse() : workers),
  ];
  return {
    smoke,
    orders: smoke ? [rotate(0)] : data.map((_, i) => rotate(i)),
    levels: smoke ? [1, 4] : [1, 4, 16],
    cycles: smoke ? 32 : 256,
    warm: smoke ? 4 : 32,
    sales: smoke ? 256 : 1024,
    transform: smoke ? 16 : 256,
  };
}

async function runHost(
  profile: Profile,
  host: Host,
  cpus: string,
  level: number,
  auth: Project['auth'],
  run: (source: Source) => Promise<void>,
) {
  if (profile === 'asgi' || profile === 'wsgi') {
    return withHost(host, cpus, (pid, url, startupMs) =>
      run({
        pid,
        startupMs,
        first: () => checkEmpty(url, auth),
        validate: () => checkAccess(url, auth),
        batch: (n) => crud(url, auth, level, n),
      }),
    );
  }
  return withLines(host, cpus, async (pid, startupMs, exchange) => {
    async function read(more: boolean) {
      const { first } = (await exchange(more ? -1 : 0)) as { first: number };
      if (!Number.isSafeInteger(first) || first <= 0) throw new Error('Invalid first response.');
      return first / 1e6;
    }
    const batch = (n: number) => jobs(exchange, profile === 'sales', level, n);
    async function firstJob() {
      const one = await jobs(exchange, profile === 'sales', 1, 1);
      check(one, 1);
      return one.samplesNs[0]! / 1e6;
    }
    await run(
      profile === 'direct'
        ? {
            pid,
            startupMs,
            first: () => read(false),
            async validate() {
              await read(true);
            },
            async batch(n) {
              return directResult(await exchange(n), n * 4);
            },
          }
        : {
            pid,
            startupMs,
            first: firstJob,
            async validate() {
              await firstJob();
            },
            batch,
          },
    );
  });
}

function check(result: Sample, count: number) {
  if (result.errors || result.skipped || result.samplesNs.length !== count)
    throw new Error('Python response verification failed before timing.');
}

export async function measurePython(
  project: Project,
  plan: ReturnType<typeof profilePlan>,
  cpus: string,
  db: Client,
  runtime: string,
) {
  const phases: { cold: Trial[]; warm: Trial[] } = { cold: [], warm: [] };
  const coldStarts: {
    target: Profile;
    repeat: number;
    concurrency: number;
    startupMs: number;
    firstOperationMs: number;
  }[] = [];
  const reset = () => db.query('TRUNCATE srijika_data.items,srijika_data.orders');
  for (const name of plan.orders[0]!) {
    await reset();
    const level = plan.levels.at(-1)!;
    await runHost(
      name,
      project.host(name, level, runtime),
      cpus,
      level,
      project.auth,
      async (source) => {
        await source.validate();
        check(
          await source.batch(level),
          level * (name === 'sales' || name === 'transform' ? 1 : 4),
        );
        await source.first();
      },
    );
  }
  for (const [i, order] of plan.orders.entries()) {
    const repeat = i + 1;
    for (const target of order) {
      const kind = target === 'sales' ? 'queue' : target === 'transform' ? 'json' : 'crud';
      const operations = kind === 'crud' ? 4 : 1;
      const n =
        target === 'sales' ? plan.sales : target === 'transform' ? plan.transform : plan.cycles;
      for (const concurrency of plan.levels) {
        await reset();
        await runHost(
          target,
          project.host(target, concurrency, runtime),
          cpus,
          concurrency,
          project.auth,
          async (source) => {
            const firstOperationMs = await source.first();
            coldStarts.push({
              target,
              repeat,
              concurrency,
              startupMs: source.startupMs,
              firstOperationMs,
            });
            for (const stage of ['cold', 'warm'] as const) {
              if (stage === 'warm') check(await source.batch(plan.warm), operations * plan.warm);
              const probe = await startTelemetry(source.pid, kind === 'crud' ? db : undefined);
              const result = await source.batch(n).finally(() => probe.stop());
              phases[stage].push({
                target,
                repeat,
                kind,
                concurrency,
                count: n * operations,
                ...result,
                telemetry: await probe.stop(),
              });
              if (result.errors || result.skipped) break;
              if (kind === 'crud') await source.first();
            }
          },
        );
      }
    }
  }
  return { coldStarts, phases };
}
