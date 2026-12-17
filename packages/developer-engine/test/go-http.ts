import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, readFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, vi } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import type { Host } from './rust-http.js';

const source = fileURLToPath(new URL('../../../examples/', import.meta.url));
type Router = 'standard' | 'chi';
const directory = { standard: 'go-http', chi: 'go-chi' };
const binary = (work: string, name: Router) =>
  join(work, name + '-server' + (process.platform === 'win32' ? '.exe' : ''));

export async function checkHosts() {
  await Promise.all(
    Object.values(directory).map(async (name) => {
      const report = await inspectBackendArchitecture(join(source, name), 'go');
      expect(report.diagnostics, name).toEqual([]);
      expect(report.files.some((file) => file.path.startsWith('cmd/'))).toBe(true);
    }),
  );
}

function tools(work: string) {
  const keep = [
    'HOME',
    'USERPROFILE',
    'PATH',
    'SYSTEMROOT',
    'TMP',
    'TEMP',
    'GOROOT',
    'GOCACHE',
    'GOMODCACHE',
    'LOCALAPPDATA',
  ];
  const env = {
    ...Object.fromEntries(keep.map((key) => [key, process.env[key]])),
    GOENV: 'off',
    GOTOOLCHAIN: 'local',
    CGO_ENABLED: '0',
    GOWORK: join(work, 'go.work'),
    GOPROXY: 'off',
    GOSUMDB: 'sum.golang.org',
  };
  const go = (args: string[], cwd = work, overrides: Record<string, string> = {}) =>
    promisify(execFile)('go', args, { cwd, env: { ...env, ...overrides }, timeout: 180_000 });
  const format = async (name: string) => {
    const { stdout } = await promisify(execFile)('gofmt', ['-l', name], {
      cwd: work,
      env,
      timeout: 15_000,
    });
    expect(stdout).toBe('');
  };
  return { go, format, env };
}

export async function buildHosts(work: string) {
  const { go, format, env } = tools(work);
  async function copy(name: string) {
    const dir = join(source, name);
    const target = join(work, name);
    const { files } = await inspectBackendArchitecture(dir, 'go');
    await Promise.all(
      ['go.mod', ...(name === 'go-chi' ? ['go.sum'] : []), ...files.map((f) => f.path)].map(
        (file) => cp(join(dir, file), join(target, file)),
      ),
    );
    await format(name);
  }
  async function compile(router: Router) {
    const module = './' + directory[router];
    const command = module + '/cmd/' + router;
    const { stdout } = await go(['list', '-mod=readonly', '-deps', command]);
    expect(stdout.split('\n').includes('github.com/go-chi/chi/v5')).toBe(router === 'chi');
    await go(['vet', '-mod=readonly', module + '/...']);
    await go(['test', '-mod=readonly', module + '/...']);
    await go(['build', '-mod=readonly', '-o', binary(work, router), command]);
  }

  // The standard host must compile before Chi is even present in the workspace.
  await copy('go-http');
  await go(
    ['work', 'init', './go-orders', './go-orders/.srijika/generated/backend/go', './go-http'],
    work,
    { GOWORK: 'off' },
  );
  await compile('standard');

  await copy('go-chi');
  const chi = join(work, 'go-chi');
  const sums = () => readFile(join(chi, 'go.sum'), 'utf8');
  const original = await sums();
  expect(original).toContain('github.com/go-chi/chi/v5 v5.2.5 h1:');
  await go(['work', 'use', './go-chi']);
  env.GOPROXY = process.env['GOPROXY'] ?? 'https://proxy.golang.org';
  await compile('chi');
  await go(['mod', 'verify'], chi, { GOWORK: 'off' });
  expect(await sums()).toBe(original);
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
    { interval: 10, timeout: 1000 },
  );
}

export async function withHost(work: string, router: Router, run: (host: Host) => Promise<void>) {
  const cwd = join(work, router);
  await mkdir(cwd);
  const args = ['--port', '0', '--concurrency', '2', '--deadline-ms', '1500'];
  const child = spawn(binary(work, router), args, {
    cwd,
    env: { PATH: '' },
    timeout: 45_000,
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
      throw new Error('Expected Go loopback address.');
    await run({
      origin,
      directory: cwd,
      async shutdown() {
        expect(child.kill(router === 'standard' ? 'SIGTERM' : 'SIGINT')).toBe(true);
        await waitUntilClosed(origin);
      },
    });
  } finally {
    lines.close();
    if (!child.killed) child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    await closed;
    clearTimeout(timer);
  }
  if (process.platform !== 'win32') expect(await closed, router).toBe(0);
}
