import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, cp, mkdir, readdir, readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, vi } from 'vitest';

const example = fileURLToPath(new URL('../../../examples/rust-http/', import.meta.url));
type Router = 'axum' | 'hyper';

export async function checkHostBudget() {
  const directory = join(example, 'src');
  const files = (await readdir(directory, { recursive: true })).filter((name) =>
    name.endsWith('.rs'),
  );
  expect(files).toContain('axum.rs');
  expect(files).toContain('hyper.rs');
  await Promise.all(
    files.map(async (name) => {
      const source = await readFile(join(directory, name), 'utf8');
      const lines = source.split('\n').filter((line) => line.trim());
      expect(lines.length, name).toBeLessThanOrEqual(28);
    }),
  );
}

export async function buildHosts(work: string) {
  const root = join(work, 'rust-http');
  await mkdir(root);
  await Promise.all([
    cp(join(example, 'src'), join(root, 'src'), { recursive: true }),
    copyFile(join(example, 'Cargo.toml'), join(root, 'Cargo.toml')),
    copyFile(join(example, 'Cargo.lock'), join(root, 'Cargo.lock')),
  ]);
  const keys = [
    'PATH',
    'HOME',
    'USERPROFILE',
    'SYSTEMROOT',
    'TEMP',
    'TMP',
    'CARGO_HOME',
    'RUSTUP_HOME',
    'RUSTUP_TOOLCHAIN',
    'CARGO_NET_OFFLINE',
  ];
  const env = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const cargo = (args: string[]) => promisify(execFile)('cargo', args, { env, timeout: 180_000 });
  const manifest = ['--manifest-path', join(root, 'Cargo.toml')];
  await cargo(['fmt', ...manifest, '--check']);
  const common = ['--locked', ...manifest];
  const build = ['build', ...common, '--target-dir', join(work, 'target')];
  await cargo([...build, '--bin', 'srijika-axum']);
  await cargo([...build, '--no-default-features', '--bin', 'srijika-hyper']);
  const { stdout } = await cargo([
    'tree',
    ...common,
    '--no-default-features',
    '--edges',
    'normal',
    '--prefix',
    'none',
  ]);
  expect(stdout).toMatch(/^hyper v/mu);
  expect(stdout).not.toMatch(/^axum(?:-core)? v/mu);
}

export interface Host {
  origin: string;
  directory: string;
  shutdown: () => Promise<void>;
}

async function waitUntilClosed(origin: string) {
  const port = Number(new URL(origin).port);
  await vi.waitFor(
    async () => {
      const socket = createConnection(port, '127.0.0.1');
      try {
        await expect(once(socket, 'connect')).rejects.toMatchObject({ code: 'ECONNREFUSED' });
      } finally {
        socket.destroy();
      }
    },
    { interval: 10, timeout: 750 },
  );
}

export async function withHost(work: string, router: Router, run: (host: Host) => Promise<void>) {
  const directory = join(work, router);
  await mkdir(directory);
  const name = 'srijika-' + router + (process.platform === 'win32' ? '.exe' : '');
  const file = join(work, 'target', 'debug', name);
  const args = ['--port', '0', '--concurrency', '2', '--deadline-ms', '1000'];
  const child = spawn(file, args, {
    cwd: directory,
    env: { PATH: '' },
    timeout: 30_000,
    killSignal: 'SIGKILL',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const closed = new Promise<number | null>((resolve) => child.once('close', resolve));
  const lines = createInterface({ input: child.stdout });
  try {
    const origin = await new Promise<string>((resolve, reject) => {
      lines.once('line', resolve);
      child.once('error', reject);
      child.once('close', () => reject(new Error(router + ' closed before reporting a port.')));
    });
    if (!/^http:\/\/127\.0\.0\.1:\d+$/u.test(origin))
      throw new Error('Expected a loopback address from ' + router);
    await run({
      origin,
      directory,
      async shutdown() {
        expect(child.kill(router === 'axum' ? 'SIGTERM' : 'SIGINT')).toBe(true);
        await waitUntilClosed(origin);
      },
    });
  } finally {
    lines.close();
    if (!child.killed) child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 4000);
    await closed;
    clearTimeout(timer);
  }
  if (process.platform !== 'win32') expect(await closed, router).toBe(0);
}

// Pass distinct HTTP header lines without Fetch combining their values.
export function readWithHeaders(url: string, headers: string[]) {
  const address = new URL(url);
  return new Promise<number>((resolve, reject) => {
    const req = request(
      address,
      {
        createConnection: () => createConnection(Number(address.port), address.hostname),
        headers: ['Host', address.host, 'Connection', 'close', ...headers],
        signal: AbortSignal.timeout(5000),
      },
      (response) => {
        response.once('error', reject);
        response.once('end', () => resolve(response.statusCode ?? 0));
        response.resume();
      },
    );
    req.once('error', reject);
    req.end();
  });
}

// A 100 Continue response confirms that the request has reached the body reader.
export async function upload(origin: string) {
  const req = request(origin + '/api/orders', {
    method: 'POST',
    headers: {
      connection: 'close',
      authorization: 'Bearer demo',
      'content-type': 'application/json',
      'transfer-encoding': 'chunked',
      expect: '100-continue',
    },
    signal: AbortSignal.timeout(5000),
  });
  const status = new Promise<number>((resolve) => {
    req.once('error', () => resolve(0));
    req.once('response', (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
  });
  const ready = once(req, 'continue');
  req.flushHeaders();
  await Promise.race([
    ready,
    status.then((code) => {
      throw new Error('Expected 100 Continue before HTTP ' + code);
    }),
  ]);
  req.write('{"note":"');
  return {
    disconnect() {
      if (req.closed) return Promise.resolve();
      return new Promise<void>((resolve) => {
        req.once('close', resolve);
        req.destroy();
      });
    },
    finish(note: string) {
      req.end(note + '"}');
      return status;
    },
    status,
  };
}
