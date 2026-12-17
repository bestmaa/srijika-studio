import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Host } from './hosts.js';

export type Exchange = (value: unknown) => Promise<unknown>;
export async function withLines(
  host: Host,
  cpus: string | null,
  run: (pid: number, elapsedMs: number, exchange: Exchange) => Promise<void>,
) {
  const start = performance.now();
  const args = cpus ? ['-c', cpus, host.binary, ...host.args] : host.args;
  const child = spawn(cpus ? '/usr/bin/taskset' : host.binary, args, {
    cwd: host.cwd,
    env: host.env,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const done = new Promise<number | null>((resolve) => {
    child.once('close', resolve);
    child.once('error', () => resolve(null));
  });
  child.stdin.on('error', () => child.kill('SIGKILL'));
  const reader = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function read() {
    const timeout = setTimeout(() => child.kill('SIGKILL'), 30000);
    try {
      const line = await reader.next();
      if (line.done || line.value.length > 131072)
        throw new Error('Missing Python benchmark frame.');
      return JSON.parse(line.value) as unknown;
    } finally {
      clearTimeout(timeout);
    }
  }
  let prior = Promise.resolve();
  const exchange: Exchange = (value) => {
    // A single worker accepts one request at a time. Include client queueing in IPC latency.
    const result = prior.then(() => {
      child.stdin.write(JSON.stringify(value) + '\n');
      return read();
    });
    prior = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
  let code: number | null;
  try {
    const ready = await read();
    if (
      !child.pid ||
      !ready ||
      typeof ready !== 'object' ||
      !('ready' in ready) ||
      ready.ready !== true
    )
      throw new Error('Python process did not become ready.');
    await run(child.pid, performance.now() - start, exchange);
  } finally {
    child.stdin.end();
    const kill = setTimeout(() => child.kill('SIGKILL'), 5000);
    code = await done;
    clearTimeout(kill);
  }
  if (code !== 0) throw new Error('Python process did not exit cleanly.');
}
