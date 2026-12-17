import { spawn } from 'node:child_process';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { pilot } from './origin.js';

export type Mode = 'custom' | 'starter' | 'headless';

async function ready(upstream: string) {
  for (let i = 0; i < 100; i++) {
    const reply = await fetch(upstream + '/api/meals', {
      signal: AbortSignal.timeout(2500),
      redirect: 'error',
    }).catch(() => undefined);
    if (reply) {
      await reply.body?.cancel();
      if (reply.status !== 403) throw new Error('Expected a protected restaurant menu.');
      return;
    }
    await delay(50);
  }
  throw new Error('Python listener not ready.');
}

export async function pythonHost(
  mode: Mode,
  origin: string,
  assets: string,
  root: string,
  output: string,
  url: string,
) {
  const python = process.env['SRIJIKA_TEST_PYTHON'];
  if (!python || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/u.test(origin))
    throw new Error('Use a Python interpreter and a loopback origin.');
  const custom = mode === 'custom';
  const child = spawn(
    python,
    ['-B', ...(custom ? [join(pilot, 'python/host.py')] : ['-m', 'server'])],
    {
      cwd: root,
      env: {
        PATH: '',
        PYTHONNOUSERSITE: '1',
        PYTHONPATH: [join(root, 'src'), output].join(delimiter),
        SRIJIKA_ORIGIN: origin,
        SRIJIKA_LOCAL_HTTP: '1',
        SRIJIKA_PORT: '0',
        SRIJIKA_ADMIN_ENABLED: mode === 'headless' ? 'false' : 'true',
        ...(!custom && { SRIJIKA_ADMIN_DIST: assets }),
        DATABASE_URL: url,
      },
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  );
  const lines = createInterface({ input: child.stdout });
  const end = new Promise<boolean>((resolve) => {
    child.once('error', () => {
      lines.close();
      resolve(false);
    });
    child.once('close', (code, signal) => resolve(code === 0 || (!custom && signal === 'SIGTERM')));
  });
  let closing: Promise<void> | undefined;
  async function stop() {
    lines.close();
    child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 15000);
    const success = await end;
    clearTimeout(force);
    if (!success) throw new Error('Restaurant ' + mode + ' failed shutdown.');
  }
  const timeout = setTimeout(() => child.kill('SIGKILL'), 20000);
  try {
    const first = await lines[Symbol.asyncIterator]().next();
    if (
      first.done ||
      !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/u.test(first.value) ||
      new URL(first.value).origin !== first.value
    )
      throw new Error('Restaurant ' + mode + ' failed to start.');
    const upstream = first.value;
    await ready(upstream);
    return { upstream, close: () => (closing ??= stop()) };
  } catch (error) {
    await stop().catch(() => undefined);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
