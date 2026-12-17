import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFile, cp, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { expect } from 'vitest';
import { exportBackend } from '../src/backend/export.js';
import { applyBackendGeneration, planBackendGeneration } from '../src/backend/generation.js';
import { rustPostgresGenerator } from '../src/backend/rust-postgres-generator.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));

export async function prepare(work: string, install?: (root: string) => Promise<void>) {
  const app = 'examples/rust-postgres';
  const source = join(repo, app);
  const root = join(work, app);
  await Promise.all(
    [app, 'crates/backend-storage', 'crates/backend-operations', 'crates/backend-identity'].map(
      async (dir) => {
        await mkdir(join(work, dir), { recursive: true });
        await Promise.all([
          cp(join(repo, dir, 'src'), join(work, dir, 'src'), { recursive: true }),
          copyFile(join(repo, dir, 'Cargo.toml'), join(work, dir, 'Cargo.toml')),
        ]);
      },
    ),
  );
  await Promise.all(
    ['Cargo.lock', 'srijika.bindings.json'].map((name) =>
      copyFile(join(source, name), join(root, name)),
    ),
  );
  await install?.(root);
  const plan = await planBackendGeneration(root, rustPostgresGenerator, 'rust');
  expect(plan.manifest.generator).toBe('rust-postgres');
  await applyBackendGeneration(root, plan.planId, rustPostgresGenerator, 'rust');
  return root;
}

export async function release(root: string, work: string) {
  const keys = [
    'HOME',
    'PATH',
    'CARGO_HOME',
    'RUSTUP_HOME',
    'RUSTUP_TOOLCHAIN',
    'CARGO_NET_OFFLINE',
  ];
  const target = resolve(process.env['CARGO_TARGET_DIR'] || join(work, 'target'));
  await promisify(execFile)(
    'cargo',
    ['build', '--release', '--locked', '--manifest-path', join(root, 'Cargo.toml')],
    {
      env: {
        ...Object.fromEntries(keys.map((key) => [key, process.env[key]])),
        CARGO_TARGET_DIR: target,
      },
      timeout: 420_000,
    },
  );
  return join(target, 'release', 'srijika-orders');
}

export interface Order {
  id: string;
  note: string;
  status: string | null;
  shipping_cents: number | null;
  cancel_count: number | null;
}

export interface Client {
  createClient(options: { baseUrl: string; headers: HeadersInit; fetch: typeof fetch }): {
    orders: {
      list(args: { query: { sort: string } }): Promise<{ data: Order[] }>;
      create(args: { input: { note: string } }): Promise<{ data: Order }>;
      read(args: { id: string }): Promise<{ data: Order }>;
      update(args: { id: string; input: { note: string } }): Promise<{ data: Order }>;
      cancel(args: { id: string; input: { grams: number } }): Promise<{ data: Order }>;
    };
  };
}

// Keep this client's inputs independent of the Rust project and its generator.
export async function originalClient(work: string) {
  const source = join(repo, 'tests/fixtures/backend/orders');
  const root = join(work, 'typescript');
  const feature = join(root, 'src/features/orders');
  const cancel = join(feature, 'operations/cancel');
  await mkdir(cancel, { recursive: true });
  await Promise.all([
    copyFile(join(source, 'orders.resource.ts'), join(feature, 'orders.resource.ts')),
    copyFile(join(source, 'cancel.mjs.in'), join(cancel, 'cancel.mjs')),
    writeFile(join(cancel, 'cancel.action.ts'), "export { cancel } from './cancel.mjs';\n"),
  ]);
  const { directory } = await exportBackend(root);
  return (await import(pathToFileURL(join(root, directory, 'client.mjs')).href)) as Client;
}

export function tokens() {
  const token = () => randomBytes(24).toString('hex');
  return { readerToken: token(), editorToken: token(), scopedToken: token() };
}
export type Tokens = ReturnType<typeof tokens>;

export const bounded: typeof fetch = (input, init) =>
  fetch(input, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });

interface Reply {
  headers?: Record<string, string>;
  status: number;
  body: unknown;
}
export type Call = (
  token: string,
  method: string,
  path: string,
  body?: object,
  cookie?: string,
  sourceOrigin?: string,
) => Promise<Reply>;
function headers(token: string) {
  return {
    // Exercise mixed-case credentials on both HTTP and direct transports.
    ...(token && { Authorization: 'Bearer ' + token }),
    'content-type': 'application/json',
  };
}

function http(origin: string): Call {
  return async (token, method, path, body, cookie, sourceOrigin) => {
    const response = await bounded(origin + path, {
      method,
      headers: {
        ...headers(token),
        ...(cookie && { cookie }),
        ...(sourceOrigin && { origin: sourceOrigin }),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    if (response.status === 204) {
      expect(await response.text()).toBe('');
      return { status: 204, body: null };
    }
    expect(response.headers.get('content-type')).toMatch(/^application\/json/u);
    return { status: response.status, body: await response.json() };
  };
}

export async function withOrders(
  runtime: {
    binary: string;
    cwd: string;
    url: string;
    tokens: Tokens;
    managed?: string;
    admin?: boolean;
  },
  mode: 'http' | 'direct',
  run: (call: Call, origin: string) => Promise<void>,
) {
  const { binary, cwd, url, tokens } = runtime;
  const args = mode === 'http' ? ['--port', '0'] : ['--direct'];
  if (runtime.managed) args.push('--managed', runtime.managed);
  const child = spawn(binary, args, {
    cwd,
    env: {
      PATH: '',
      DATABASE_URL: url,
      ...(runtime.admin === false && { SRIJIKA_ADMIN_ENABLED: 'false' }),
      SRIJIKA_READER_TOKEN: tokens.readerToken,
      SRIJIKA_EDITOR_TOKEN: tokens.editorToken,
      SRIJIKA_SCOPED_TOKEN: tokens.scopedToken,
    },
    timeout: 60_000,
    killSignal: 'SIGKILL',
  });
  const closed = new Promise<number | null>((resolve) => {
    child.once('error', () => resolve(null));
    child.once('close', resolve);
  });
  child.stdin.on('error', () => child.kill());
  child.stderr.resume();
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function next() {
    const line = await lines.next();
    if (line.done) throw new Error('Orders stopped before replying in ' + mode + ' mode.');
    return line.value;
  }
  const direct: Call = async (token, method, path, body, cookie, sourceOrigin) => {
    child.stdin.write(
      JSON.stringify({
        method,
        path,
        headers: {
          ...headers(token),
          ...(cookie && { cookie }),
          ...(sourceOrigin && { origin: sourceOrigin }),
        },
        body,
      }) + '\n',
    );
    return JSON.parse(await next()) as Reply;
  };
  try {
    if (mode === 'direct') await run(direct, '');
    else {
      const origin = await next();
      if (!/^http:\/\/127\.0\.0\.1:\d+$/u.test(origin))
        throw new Error('Expected a loopback Orders host.');
      await run(http(origin), origin);
    }
  } finally {
    if (mode === 'direct') child.stdin.end();
    else child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    await closed;
    clearTimeout(timer);
  }
  expect(await closed, mode).toBe(0);
}
