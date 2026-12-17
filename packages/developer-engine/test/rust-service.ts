import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { expect } from 'vitest';

function buildEnvironment() {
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
  return Object.fromEntries(keys.map((key) => [key, process.env[key]]));
}

type Diagnostic = { code: string; files: string[] };
function errors(stdout: string) {
  const diagnostics: Diagnostic[] = [];
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    const event = JSON.parse(line) as {
      reason: string;
      message?: { level: string; code?: { code: string }; spans: { file_name: string }[] };
    };
    if (event.reason !== 'compiler-message' || event.message?.level !== 'error') continue;
    diagnostics.push({
      code: event.message.code?.code ?? 'error',
      files: event.message.spans.map((span) => span.file_name.replaceAll('\\', '/')),
    });
  }
  return diagnostics;
}

// Keep Cargo output and its target directory separate from the reviewed generated files.
export function build(crate: string, target: string, offline = false) {
  const args = [
    'build',
    '--quiet',
    '--locked',
    '--message-format=json',
    '--manifest-path',
    join(crate, 'Cargo.toml'),
    '--target-dir',
    target,
  ];
  if (offline) args.push('--offline');
  return new Promise<{ status: number; errors: Diagnostic[] }>((resolve, reject) => {
    execFile(
      'cargo',
      args,
      { env: buildEnvironment(), timeout: 180_000, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout) => {
        if (error && typeof error.code !== 'number') {
          reject(new Error('Cargo did not finish. Check the Rust toolchain and build timeout.'));
          return;
        }
        try {
          resolve({
            status: typeof error?.code === 'number' ? error.code : 0,
            errors: errors(stdout),
          });
        } catch {
          reject(new Error('Expected Cargo compiler messages in JSON format.'));
        }
      },
    );
  });
}

interface Command {
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
}
interface Reply {
  status: number;
  body: unknown;
}
interface Transport {
  send: (command: Command) => Promise<Reply>;
  fetch: typeof fetch;
}

function transport(child: ChildProcessWithoutNullStreams): Transport {
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[
    Symbol.asyncIterator
  ]();
  async function send(command: Command) {
    child.stdin.write(JSON.stringify(command) + '\n');
    const line = await lines.next();
    if (line.done) throw new Error('The Rust service stopped before replying.');
    const reply = JSON.parse(line.value) as Reply;
    expect(Object.keys(reply).sort()).toEqual(['body', 'status']);
    if (reply.status === 204) expect(reply.body).toBeNull();
    if (reply.status >= 400) {
      expect(Object.keys(reply.body as Record<string, unknown>)).toEqual(['error']);
      expect(reply.body).toHaveProperty('error', expect.any(String));
    }
    return reply;
  }
  return {
    send,
    async fetch(input, init) {
      const request = new Request(input, init);
      const { pathname, search } = new URL(request.url);
      const body: unknown = request.body ? await request.json() : undefined;
      const { status, body: response } = await send({
        path: pathname + search,
        method: request.method,
        headers: Object.fromEntries(request.headers),
        ...(body !== undefined && { body }),
      });
      return status === 204 ? new Response(null, { status }) : Response.json(response, { status });
    },
  };
}

export async function standalone(
  target: string,
  directory: string,
  run: (transport: Transport) => Promise<void>,
) {
  const file = process.platform === 'win32' ? 'srijika-service.exe' : 'srijika-service';
  const executable = join(directory, file);
  await mkdir(directory);
  await copyFile(join(target, 'debug', file), executable);
  const child = spawn(executable, [], { cwd: directory, env: { PATH: '' }, timeout: 20_000 });
  const closed = new Promise<number | null>((resolve) => {
    child.on('error', () => resolve(null));
    child.once('close', resolve);
  });
  child.stdin.on('error', () => child.kill());
  try {
    await run(transport(child));
  } finally {
    child.stdin.end();
    await closed;
  }
  expect(await closed).toBe(0);
}
