import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { buildIsolated } from './isolated-build.js';
import { quoteService } from './isolated-quote.js';

export type IsolatedTarget = 'typescript' | 'go' | 'rust';
export type IsolatedKind = 'json' | 'queue' | 'gateway';
export interface IsolatedResult {
  elapsedNs: number;
  samplesNs: number[];
  results: number[];
  errors: number;
}
export interface IsolatedHost {
  pid: number;
  run(kind: IsolatedKind, concurrency: number, count: number): Promise<IsolatedResult>;
  close(): Promise<void>;
}
export interface IsolatedSuite {
  start(target: IsolatedTarget, cpus: string): Promise<IsolatedHost>;
  close(): Promise<void>;
}

export function expected(kind: IsolatedKind, index: number) {
  if (kind === 'json') return 2276800072;
  if (kind === 'queue') return 250;
  return 110 + Math.trunc((index % 250) / 10);
}

function parse(reply: unknown, count: number) {
  const b = reply as IsolatedResult;
  const values = (arr: number[], min: number, max: number) =>
    Array.isArray(arr) &&
    arr.length === count &&
    arr.every((n) => Number.isSafeInteger(n) && n >= min && n <= max);
  if (
    !b ||
    !Number.isSafeInteger(b.elapsedNs) ||
    b.elapsedNs < 1 ||
    !values(b.samplesNs, 1, b.elapsedNs) ||
    !values(b.results, -1, 0xffffffff) ||
    b.errors !== b.results.filter((v) => v === -1).length
  )
    throw new Error('Invalid isolated timing report.');
  return b;
}

async function launch(
  work: string,
  port: number,
  command: string[],
  cpus: string,
): Promise<IsolatedHost> {
  if (!/^\d+(?:[-,]\d+)*$/.test(cpus)) throw new Error('Expected a CPU list.');
  const child = spawn('/usr/bin/taskset', ['-c', cpus, ...command], {
    cwd: work,
    env: { PATH: '', SRIJIKA_QUOTE_PORT: String(port), TOKIO_WORKER_THREADS: '2', GOMAXPROCS: '2' },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const exited = new Promise<number | null>((resolve) => {
    child.once('close', resolve);
    child.once('error', () => resolve(null));
  });
  child.stdin.on('error', () => child.kill('SIGKILL'));
  const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function read(timeout: number): Promise<unknown> {
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
    try {
      const line = await replies.next();
      if (line.done || line.value.length > 512 * 1024)
        throw new Error('Missing isolated worker response.');
      return JSON.parse(line.value) as unknown;
    } finally {
      clearTimeout(timer);
    }
  }
  try {
    const hello = (await read(20000)) as { ready?: boolean };
    if (!child.pid || hello?.ready !== true) throw new Error('Failed to start isolated worker.');
  } catch (error) {
    child.kill('SIGKILL');
    await exited;
    throw error;
  }
  let active = false,
    closed = false;
  return {
    pid: child.pid,
    async run(kind, concurrency, count) {
      if (active || closed) throw new Error('Isolated worker unavailable.');
      if (
        !['json', 'queue', 'gateway'].includes(kind) ||
        !Number.isInteger(concurrency) ||
        concurrency < 1 ||
        concurrency > 16 ||
        !Number.isInteger(count) ||
        count < 1 ||
        count > (kind === 'queue' ? 1024 : 10000)
      )
        throw new Error('Invalid isolated batch.');
      active = true;
      try {
        child.stdin.write(JSON.stringify({ kind, concurrency, count }) + '\n');
        return parse(await read(180000), count);
      } finally {
        active = false;
      }
    },
    async close() {
      if (closed) return;
      closed = true;
      child.stdin.end();
      const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
      const code = await exited;
      clearTimeout(timer);
      if (code !== 0) throw new Error('Isolated worker exited abnormally.');
    },
  };
}

export async function prepareIsolated(work: string): Promise<IsolatedSuite> {
  const dir = await mkdtemp(join(work, 'isolated-'));
  const clean = () => rm(dir, { recursive: true, force: true });
  try {
    const commands = await buildIsolated(dir);
    const quote = await quoteService();
    const workers = new Set<IsolatedHost>();
    let closed = false;
    return {
      async start(target, cpus) {
        if (closed) throw new Error('The isolated suite is closed.');
        const worker = await launch(dir, quote.port, commands[target], cpus);
        workers.add(worker);
        return worker;
      },
      async close() {
        if (closed) return;
        closed = true;
        const results = await Promise.allSettled([...workers].map((w) => w.close()));
        await quote.close();
        await clean();
        if (results.some((r) => r.status === 'rejected'))
          throw new Error('Isolated worker cleanup failed.');
      },
    };
  } catch (error) {
    await clean();
    throw error;
  }
}
