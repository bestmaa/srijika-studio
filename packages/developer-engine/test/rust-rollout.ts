import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { serve } from '@hono/node-server';
import { expect, vi } from 'vitest';
import { inspectBackend } from '../src/backend/compiler.js';
import { exportBackend } from '../src/backend/export.js';
import { createBackendHttpApp, loadRuntimeBindings } from '../src/backend/http.js';
import { readMigrations } from '../src/backend/migrations.js';
import { approved } from './rust-candidate.js';
import { bounded, type Client, type Tokens } from './rust-operations.js';

export interface Rollout {
  api: string;
  binary: string;
  work: string;
  runtime: string;
  history: string;
  tokens: Tokens;
}

export async function artifacts(work: string, api: string, example: string, go?: string) {
  const fixture = fileURLToPath(new URL('../../../tests/fixtures/backend/', import.meta.url));
  const action = join(api, 'src/features/orders/operations/cancel');
  const history = await approved(work, api);
  const migrations = await readMigrations(api);
  await mkdir(join(api, 'bin'));
  await Promise.all([
    copyFile(join(fixture, 'orders/srijika.gateways.json'), join(api, 'srijika.gateways.json')),
    copyFile(join(fixture, 'orders/cancel.mjs.in'), join(action, 'cancel.mjs')),
    writeFile(join(action, 'cancel.action.ts'), "export { cancel } from './cancel.mjs';\n"),
    promisify(execFile)(process.env['SRIJIKA_TEST_CC'] ?? 'cc', [
      join(fixture, 'shipping.c'),
      '-O2',
      '-o',
      join(api, 'bin/shipping'),
    ]),
  ]);
  const [ts, rust, candidate] = await Promise.all([
    exportBackend(api),
    exportBackend(example, undefined, { target: 'rust' }),
    go ? exportBackend(go, undefined, { target: 'go' }) : undefined,
  ]);
  // The managed starter also models private tables without routes. Its OpenAPI must still match.
  const spec = (root: string, directory: string) =>
    readFile(join(root, directory, 'openapi.json'), 'utf8');
  const [original, peer, next] = await Promise.all([
    spec(api, ts.directory),
    spec(example, rust.directory),
    go && candidate ? spec(go, candidate.directory) : undefined,
  ]);
  expect(peer).toBe(original);
  if (candidate) {
    expect(next).toBe(original);
    expect(candidate.revision).toBe(rust.revision);
  }
  const clientPath = join(api, ts.directory, 'client.mjs');
  const sdk = (await import(pathToFileURL(clientPath).href)) as Client;
  return { history, sdk, migrations, clientPath };
}

// Only the upstream changes. The generated client and session are kept for the entire cutover.
export function client(sdk: Client, cookie: string) {
  let upstream = '';
  const fixed = 'https://orders.invalid';
  const { orders } = sdk.createClient({
    baseUrl: fixed,
    headers: { cookie },
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (url.origin !== fixed || !upstream) throw new Error('Unexpected client origin.');
      return bounded(new Request(upstream + url.pathname + url.search, request));
    },
  });
  return {
    orders,
    pointAt(origin: string) {
      upstream = origin;
    },
  };
}

export async function withHono<T>(config: Rollout, run: (origin: string) => Promise<T>) {
  const { api, runtime, tokens } = config;
  vi.stubEnv('DATABASE_URL', runtime);
  vi.stubEnv('SRIJIKA_ADMIN_ENABLED', 'true');
  vi.stubEnv('SRIJIKA_LOCAL_HTTP', undefined);
  vi.stubEnv('SRIJIKA_ORIGIN', undefined);
  vi.stubEnv('ORDERS_READ_TOKEN', undefined);
  try {
    const starter = await loadRuntimeBindings(api);
    const read = ['GET /api/orders', 'GET /api/orders/:id'];
    const write = ['POST /api/orders', 'PATCH /api/orders/:id', 'POST /api/orders/:id/cancel'];
    const service = await createBackendHttpApp(api, (await inspectBackend(api)).model!, {
      ...starter,
      gateways: {
        shipping: { executables: { [process.platform + '-' + process.arch]: 'bin/shipping' } },
      },
      authenticate(request) {
        const token = request.headers.get('authorization');
        if (token === 'Bearer ' + tokens.readerToken) return 'reader';
        if (token === 'Bearer ' + tokens.editorToken) return 'editor';
        return null;
      },
      routeAccess(actor, route) {
        if (actor === 'reader') return read.includes(route);
        if (actor === 'editor') return read.includes(route) || write.includes(route);
        return starter.routeAccess!(actor, route);
      },
    });
    try {
      const server = serve({
        fetch: service.app.fetch,
        hostname: '127.0.0.1',
        port: 0,
        overrideGlobalObjects: false,
      });
      try {
        await once(server, 'listening');
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('Missing Hono port.');
        return await run('http://127.0.0.1:' + address.port);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      await service.close();
    }
  } finally {
    vi.unstubAllEnvs();
  }
}

export async function withNative<T>(
  config: Rollout,
  run: (origin: string, stop: () => void) => Promise<T>,
) {
  const { work, api, runtime, binary, tokens, history } = config;
  const child = spawn(binary, ['--port', '0', '--managed', api], {
    cwd: join(work, 'empty'),
    env: {
      PATH: '',
      DATABASE_URL: runtime,
      SRIJIKA_HISTORY_FILE: history,
      SRIJIKA_READER_TOKEN: tokens.readerToken,
      SRIJIKA_EDITOR_TOKEN: tokens.editorToken,
    },
    timeout: 60_000,
    killSignal: 'SIGKILL',
  });
  const closed = new Promise<number | null>((resolve) => {
    child.once('error', () => resolve(null));
    child.once('close', resolve);
  });
  child.stderr.resume();
  const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const stop = () => {
    if (!child.killed) child.kill('SIGTERM');
  };
  let result: T;
  try {
    const first = await output.next();
    if (first.done || !/^http:\/\/127\.0\.0\.1:\d+$/u.test(first.value))
      throw new Error('Native release did not announce a port.');
    const origin = first.value;
    const ready = await bounded(origin + '/readyz');
    expect(ready.status).toBe(200);
    expect(await ready.json()).toEqual({ ready: true });
    result = await run(origin, stop);
  } finally {
    stop();
    const timeout = setTimeout(() => child.kill('SIGKILL'), 10_000);
    await closed;
    clearTimeout(timeout);
  }
  expect(await closed, 'Graceful termination').toBe(0);
  return result;
}
