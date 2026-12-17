import { execFile, spawn } from 'node:child_process';
import { symlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Target } from './build.js';

export async function compileHono(root: string) {
  const engine = fileURLToPath(new URL('../../', import.meta.url));
  const compiler = createRequire(join(engine, '../cli/package.json')).resolve(
    'esbuild/bin/esbuild',
  );
  const file = join(root, 'hono.mjs');
  await symlink(join(engine, 'node_modules'), join(root, 'node_modules'), 'junction');
  await promisify(execFile)(
    compiler,
    [
      'test/restaurant/runtime-hono.ts',
      '--bundle',
      '--platform=node',
      '--target=node22',
      '--format=esm',
      '--outfile=' + file,
      '--external:pg',
      '--external:typescript',
      '--external:hono',
      '--external:@hono/node-server',
      '--external:@electric-sql/*',
    ],
    { cwd: engine, timeout: 60_000 },
  );
  return file;
}

function loopback(url: string) {
  return /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/u.test(url) && Number(url.split(':')[2]) <= 65535;
}

export async function launch(
  file: string,
  target: Target,
  origin: string,
  api: string,
  runtime: string,
  history: string,
) {
  if (!loopback(origin)) throw new Error('Expected a loopback restaurant origin.');
  const node = target === 'typescript';
  const child = spawn(
    node ? process.execPath : file,
    node ? [file] : ['--port', '0', '--managed', api],
    {
      cwd: api,
      env: {
        PATH: '',
        DATABASE_URL: runtime,
        SRIJIKA_ORIGIN: origin,
        SRIJIKA_LOCAL_HTTP: '1',
        SRIJIKA_ADMIN_ENABLED: 'true',
        ...(node ? { NODE_ENV: 'production' } : { SRIJIKA_HISTORY_FILE: history }),
      },
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  );
  const lines = createInterface({ input: child.stdout });
  const exited = new Promise<number | null>((resolve) => {
    child.once('error', () => {
      lines.close();
      resolve(null);
    });
    child.once('close', resolve);
  });
  async function stop() {
    lines.close();
    if (!child.killed) child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 10_000);
    const code = await exited;
    clearTimeout(force);
    return code;
  }
  const timeout = setTimeout(() => child.kill('SIGKILL'), 20_000);
  try {
    const first = await lines[Symbol.asyncIterator]().next();
    if (first.done || !loopback(first.value)) throw new Error(target + ' listener failed.');
    const upstream = first.value;
    if (!node) {
      const response = await fetch(upstream + '/readyz', {
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      });
      await response.body?.cancel();
      if (response.status !== 200) throw new Error(target + ' failed readiness.');
    }
    return {
      upstream,
      async close() {
        if ((await stop()) !== 0) throw new Error(target + ' failed graceful shutdown.');
      },
    };
  } catch (error) {
    await stop();
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
