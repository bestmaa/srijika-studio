import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  adapterVersion,
  startBackendAdapter,
  type AdapterCapability,
  type AdapterContext,
  type AdapterHandle,
  type BackendAdapter,
} from './adapter.js';
import { checkRollback, fixture, prepareFixture } from './adapter-fixture.js';
import { checkAdapterProbe, type AdapterProbes } from './adapter-probes.js';

export type { AdapterProbes } from './adapter-probes.js';

export interface AdapterSubject {
  adapter: BackendAdapter;
  request(request: Request): Promise<Response>;
  probes?: AdapterProbes;
}
export interface ConformanceOptions {
  required?: readonly AdapterCapability[];
  timeoutMs?: number;
}
export interface ConformanceCase {
  id: string;
  status: 'passed' | 'failed' | 'unsupported';
  message?: string;
}
export interface ConformanceReport {
  contractVersion: typeof adapterVersion;
  ok: boolean;
  cases: ConformanceCase[];
}

export function createExampleSubject(): AdapterSubject {
  let current: AdapterContext | undefined;
  return {
    adapter: {
      version: adapterVersion,
      capabilities: [],
      start(context) {
        current = context;
        return Promise.resolve();
      },
      close() {
        current = undefined;
        return Promise.resolve();
      },
    },
    request(request) {
      if (!current) return Promise.resolve(new Response(null, { status: 503 }));
      return current.dispatch(request);
    },
  };
}

const optional = ['sessions', 'storage', 'cache', 'queues', 'gateways'] as const;

function reporter(timeoutMs: number) {
  const cases: ConformanceCase[] = [];
  async function run(id: string, check: (signal: AbortSignal) => Promise<void>) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('Timeout'));
      }, timeoutMs);
    });
    try {
      await Promise.race([timeout, check(controller.signal)]);
      cases.push({ id, status: 'passed' });
      return true;
    } catch {
      cases.push({
        id,
        status: 'failed',
        message: controller.signal.aborted ? 'Check timed out.' : 'Contract check failed.',
      });
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
  function report(): ConformanceReport {
    return {
      contractVersion: adapterVersion,
      ok: cases.every((c) => c.status !== 'failed'),
      cases,
    };
  }
  return { cases, run, report };
}

export async function runAdapterConformance(
  subject: AdapterSubject,
  options: ConformanceOptions = {},
): Promise<ConformanceReport> {
  const timeoutMs = options.timeoutMs ?? 5000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000)
    throw new Error('Choose timeoutMs between 1 and 60000.');
  const { adapter } = subject;
  const required = new Set(options.required ?? []);
  const { run, cases, report } = reporter(timeoutMs);
  if (!Array.isArray(adapter?.capabilities)) {
    cases.push({ id: 'startup', status: 'failed', message: 'Expected adapter capabilities.' });
    return report();
  }
  const offered = new Set<AdapterCapability>(adapter.capabilities);
  for (const name of required) {
    if (!optional.includes(name) || !offered.has(name))
      cases.push({
        id: optional.includes(name) ? name : 'capabilities',
        status: 'failed',
        message: 'Required capability unavailable.',
      });
  }
  if (cases.length) return report();
  const root = await realpath(await mkdtemp(join(tmpdir(), 'srijika-adapter-')));
  const stop = new AbortController();
  let handle: AdapterHandle | undefined;
  let context!: AdapterContext;
  let stopped = false;
  try {
    await prepareFixture(root);
    const sample = fixture(subject);
    const booted = await run('startup', async (signal) => {
      if (
        typeof adapter.start !== 'function' ||
        typeof adapter.close !== 'function' ||
        typeof subject.request !== 'function'
      )
        throw new Error('Incomplete host.');
      handle = await startBackendAdapter(
        root,
        sample.bindings,
        {
          version: adapter.version,
          capabilities: adapter.capabilities,
          start(ctx) {
            context = ctx;
            return adapter.start(ctx);
          },
          close() {
            return adapter.close();
          },
        },
        { required: [...required], signal: AbortSignal.any([stop.signal, signal]) },
      );
    });
    if (!booted) return report();
    await run('routing', (signal) => sample.routing(signal));
    await run('authentication', (signal) => sample.authentication(signal));
    await run('projection', (signal) => sample.projection(signal));
    await run('denied-operation', (signal) => sample.deny(context, signal));
    await run('rollback', (signal) => checkRollback(context, signal));
    await run('timeout', (signal) => sample.timeout(signal));
    for (const name of optional) {
      if (!offered.has(name)) cases.push({ id: name, status: 'unsupported' });
      else if (name === 'sessions') await run(name, (signal) => sample.sessions(signal));
      else await run(name, (signal) => checkAdapterProbe(name, subject.probes ?? {}, signal));
    }
    await run('shutdown', async (signal) => {
      stopped = true;
      await handle!.close();
      await sample.stopped(signal);
    });
    return report();
  } finally {
    stop.abort();
    try {
      if (handle && !stopped) await handle.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
}
