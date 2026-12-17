import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect } from 'vitest';
import { readMigrations } from '../src/backend/migrations.js';
import { check } from './rust-identity.js';

const exec = promisify(execFile);
const releaseDir = fileURLToPath(
  new URL('../../../examples/rust-postgres/release/', import.meta.url),
);
export interface Candidate {
  language?: 'go' | 'rust';
  work: string;
  binary: string;
  url: string;
  history: string;
  token: string;
}

export async function testHost(example: string, work: string) {
  const args = [
    '--manifest-path',
    join(example, 'Cargo.toml'),
    '--target-dir',
    resolve(process.env['CARGO_TARGET_DIR'] || join(work, 'target')),
    '--release',
    '--locked',
  ];
  await exec('cargo', ['test', ...args], { timeout: 120000 });
  await exec('cargo', ['clippy', ...args, '--all-targets', '--', '-D', 'warnings'], {
    timeout: 180000,
  });
}

export async function approved(work: string, api: string) {
  const history = join(work, 'history.json');
  const script = join(releaseDir, 'history.ts');
  const [migrations, { stdout }] = await Promise.all([
    readMigrations(api),
    exec(process.execPath, ['--experimental-strip-types', script, api]),
  ]);
  expect(migrations.length).toBeGreaterThan(0);
  expect(JSON.parse(stdout)).toEqual(migrations.map(({ id, checksum }) => [id, checksum]));
  const pending = join(api, 'migrations/srijika/.pending-rollout');
  await mkdir(pending);
  try {
    const rejected = await exec(process.execPath, ['--experimental-strip-types', script, api]).then(
      () => false,
      (e: unknown) => {
        const result = e as { code: number; stdout: string };
        return result.code === 1 && result.stdout === '';
      },
    );
    expect(rejected, 'Do not release a partially written plan').toBe(true);
  } finally {
    await rm(pending, { recursive: true });
  }
  await writeFile(history, stdout, { flag: 'wx' });
  await chmod(history, 0o644);
  return history;
}

function environment(c: Candidate) {
  return { DATABASE_URL: c.url, SRIJIKA_READER_TOKEN: c.token, SRIJIKA_HISTORY_FILE: c.history };
}

export async function refused(c: Candidate, args = ['--port', '0']) {
  let error: unknown;
  try {
    await exec(c.binary, args, {
      env: { ...environment(c), PATH: '' },
      cwd: c.work,
      timeout: 8000,
      killSignal: 'SIGKILL',
    });
  } catch (e) {
    error = e;
  }
  const exit = error as { code?: number; stdout?: string; stderr?: string } | undefined;
  check(exit?.code, 1, 'Candidate must exit before accepting traffic');
  check(exit?.stdout, '', 'No address or reply before verification');
  check(
    exit?.stderr?.trim(),
    c.language === 'go'
      ? 'Check SRIJIKA_HISTORY_FILE and migration history.'
      : 'Error: "Check SRIJIKA_HISTORY_FILE and migration history."',
    'Redacted failure',
  );
}

export async function native(c: Candidate, run: (origin: string) => Promise<void>) {
  const child = spawn(c.binary, ['--port', '0'], {
    cwd: c.work,
    env: { ...environment(c), PATH: '' },
    timeout: 35000,
    killSignal: 'SIGKILL',
  });
  const end = new Promise<number | null>((resolve, reject) => {
    child.once('close', resolve);
    child.once('error', reject);
  });
  const output: string[] = [];
  child.stderr.setEncoding('utf8').on('data', (s: string) => output.push(s));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  try {
    const address = await lines.next();
    if (address.done || !/^http:\/\/127\.0\.0\.1:\d+$/u.test(address.value))
      throw new Error('Missing candidate address.');
    await run(address.value);
  } finally {
    child.kill('SIGTERM');
    await end;
  }
  expect(await end).toBe(0);
  check((await lines.next()).done, true, 'Only the listener address belongs on stdout');
  return output.join('');
}

async function docker(args: string[], env = process.env) {
  return exec('docker', args, { timeout: 30000, env });
}

export async function container(c: Candidate, run: (origin: string) => Promise<void>) {
  const name = 'srijika-check-' + randomUUID();
  const image = name + ':rc';
  await exec(
    'sh',
    [
      '-c',
      'umask 077 && exec "$@"',
      'build',
      process.execPath,
      '--experimental-strip-types',
      c.language === 'go'
        ? fileURLToPath(new URL('../../../examples/go-postgres/release/image.ts', import.meta.url))
        : join(releaseDir, 'image.ts'),
      c.binary,
      image,
    ],
    { timeout: 150000 },
  );
  try {
    await docker(
      [
        'run',
        '-d',
        '--name',
        name,
        '--network',
        'host',
        '--read-only',
        '--cap-drop',
        'ALL',
        '--security-opt',
        'no-new-privileges',
        '--mount',
        'type=bind,src=' + c.history + ',dst=/history.json,readonly',
        '-e',
        'SRIJIKA_HISTORY_FILE=/history.json',
        '-e',
        'DATABASE_URL',
        '-e',
        'SRIJIKA_READER_TOKEN',
        image,
        '--port',
        '0',
      ],
      { ...process.env, ...environment(c) },
    );
    const settings = await docker(['inspect', '--format', '{{.Config.User}}', name]);
    expect(settings.stdout.trim()).toBe('65532:65532');
    let origin = '';
    await expect
      .poll(
        async () => {
          const { stdout } = await docker(['logs', name]);
          origin = stdout.trim();
          return /^http:\/\/127\.0\.0\.1:\d+$/u.test(origin);
        },
        { timeout: 12000 },
      )
      .toBe(true);
    const missing = await docker(['exec', name, 'node', '--version']).then(
      () => false,
      (err: unknown) => {
        const result = err as { stdout: string; stderr: string };
        return /executable file not found|no such file or directory/iu.test(
          result.stdout + result.stderr,
        );
      },
    );
    expect(missing, 'Image must not contain a Node runtime').toBe(true);
    await run(origin);
    await docker(['stop', '--time', '15', name]);
    const exit = await docker(['inspect', '--format', '{{.State.ExitCode}}', name]);
    expect(exit.stdout.trim()).toBe('0');
    const logs = await docker(['logs', name]);
    check(logs.stdout.trim(), origin, 'No extra container output');
    return logs.stderr;
  } finally {
    await docker(['rm', '--force', name]).catch(() => undefined);
    await docker(['image', 'rm', image]);
  }
}
