import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from 'pg';
import { expect } from 'vitest';

const exec = promisify(execFile);
const manifest = fileURLToPath(
  new URL('../../../crates/backend-storage/Cargo.toml', import.meta.url),
);

export async function buildVerifier(work: string) {
  const target = join(work, 'target');
  const names = [
    'HOME',
    'PATH',
    'CARGO_HOME',
    'RUSTUP_HOME',
    'RUSTUP_TOOLCHAIN',
    'CARGO_NET_OFFLINE',
  ];
  await exec(
    'cargo',
    [
      'build',
      '--locked',
      '--manifest-path',
      manifest,
      '--target-dir',
      target,
      '--example',
      'verify',
    ],
    {
      env: Object.fromEntries(names.map((key) => [key, process.env[key]])),
      timeout: 180_000,
    },
  );
  return join(target, 'debug', 'examples', 'verify');
}

async function availablePort() {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const address = socket.address();
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  if (!address || typeof address === 'string') throw new Error('Missing PostgreSQL port.');
  return address.port;
}

interface Cluster {
  admin: Client;
  url: string;
  reader: string;
  runtime: string;
}

export async function withPostgres(
  work: string,
  bin: string,
  run: (cluster: Cluster) => Promise<void>,
) {
  const data = join(work, 'pg');
  const port = await availablePort();
  const ctl = join(bin, 'pg_ctl');
  const url = 'postgresql://postgres@/postgres?host=' + encodeURIComponent(data) + '&port=' + port;
  const admin = new Client({ connectionString: url });
  const password = randomBytes(24).toString('hex');
  const runtime =
    'postgresql://orders_runtime:' + password + '@127.0.0.1:' + port + '/postgres?sslmode=disable';
  const reader = url.replace('postgres@', 'orders_reader@');
  try {
    await exec(join(bin, 'initdb'), [
      '-D',
      data,
      '-U',
      'postgres',
      '--auth-local=trust',
      '--auth-host=scram-sha-256',
      '--encoding=UTF8',
      '--no-locale',
    ]);
    await exec(ctl, [
      '-D',
      data,
      '-l',
      join(work, 'pg.log'),
      '-o',
      '-h 127.0.0.1 -k . -p ' + port,
      '-w',
      'start',
    ]);
    await admin.connect();
    await admin.query("CREATE ROLE orders_runtime LOGIN PASSWORD '" + password + "'");
    await admin.query('CREATE ROLE orders_reader LOGIN');
    await run({ admin, url, reader, runtime });
  } finally {
    try {
      await admin.end();
    } finally {
      if (existsSync(join(data, 'postmaster.pid'))) await exec(ctl, ['-D', data, '-w', 'stop']);
    }
  }
}

export interface Verifier {
  send: (command: string) => void;
  read: (step: string) => Promise<unknown>;
}

export async function withVerifier(
  language: 'Rust' | 'Go',
  binary: string,
  runtime: string,
  checksum: string,
  run: (native: Verifier) => Promise<void>,
) {
  const child = spawn(binary, [checksum], {
    env: { PATH: '', DATABASE_URL: runtime },
    timeout: 30_000,
    killSignal: 'SIGKILL',
  });
  const closed = new Promise<number | null>((resolve) => {
    child.once('error', () => resolve(null));
    child.once('close', resolve);
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  child.stdin.on('error', () => child.kill());
  let diagnostic = '';
  child.stderr.on('data', (chunk: Buffer) => {
    diagnostic +=
      chunk
        .toString()
        .match(/Error: [a-z]+|verify\/[a-z_]+\.(?:rs|go):\d+|(?:left|right): Err\([a-z]+\)/giu)
        ?.join(' ') ?? '';
  });
  try {
    await run({
      send(command) {
        child.stdin.write(command + '\n');
      },
      async read(step) {
        const next = await lines.next();
        if (next.done) throw new Error(language + ' stopped during ' + step + '. ' + diagnostic);
        return JSON.parse(next.value) as unknown;
      },
    });
  } finally {
    child.stdin.end();
    const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
    await closed;
    clearTimeout(timer);
  }
  expect(await closed, diagnostic).toBe(0);
}
