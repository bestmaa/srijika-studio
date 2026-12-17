import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, readdir, realpath, rename } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { expect } from 'vitest';

const exec = promisify(execFile);
const digest = async (file: string) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex');

async function hashes(directory: string) {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  expect(entries.every((entry) => entry.isFile() || entry.isDirectory())).toBe(true);
  return Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(directory.length + 1))
      .sort()
      .map(async (path) => [path, await digest(join(directory, path))]),
  );
}

// Generate the actual image input with the installed CLI, preserving the engine output as a reference.
export async function releaseSources(
  root: string,
  language: 'rust' | 'go',
  work: string,
  cli: string,
) {
  expect(isAbsolute(cli)).toBe(true);
  const entry = await realpath(cli);
  expect(entry.endsWith('/node_modules/@srijika/cli/dist/cli.mjs')).toBe(true);
  const generator = language + '-postgres';
  const generated = join(root, '.srijika/generated/backend', generator);
  const reference = join(work, 'engine-output');
  await rename(generated, reference);
  const run = async (...args: string[]) => {
    const result = await exec(
      process.execPath,
      [
        entry,
        'backend',
        'generate',
        root,
        '--target',
        language,
        '--generator',
        generator,
        '--json',
        ...args,
      ],
      { cwd: work, env: { PATH: '' }, timeout: 60000 },
    );
    return JSON.parse(result.stdout) as { planId: string; changes: { kind: string }[] };
  };
  const plan = await run();
  expect(plan.changes.length).toBeGreaterThan(1);
  expect(plan.changes.every((c) => c.kind === 'create')).toBe(true);
  await run('--apply', plan.planId);
  const [before, after] = await Promise.all([hashes(reference), hashes(generated)]);
  expect(after).toEqual(before);
}

// Inspect only image metadata. The running container's environment contains disposable credentials.
export async function inspectImage(image: string, name: string, binary: string, work: string) {
  const run = (...args: string[]) => exec('docker', args, { timeout: 30000 });
  const { stdout } = await run('image', 'inspect', '--format', '{{json .Config}}', image);
  const config = JSON.parse(stdout) as {
    User: string;
    Entrypoint: string[];
    Cmd: string[];
    Env: string[];
  };
  expect(config.User).toBe('65532:65532');
  expect(config.Entrypoint).toEqual(['/srijika-orders']);
  expect(config.Cmd).toEqual(['--port', '3000']);
  const ca = '/etc/ssl/certs/ca-certificates.crt';
  expect(config.Env.includes('SSL_CERT_FILE=' + ca)).toBe(true);
  expect(config.Env.every((s) => /^(SSL_CERT_FILE|LD_LIBRARY_PATH|PATH)=/u.test(s))).toBe(true);
  const settings = await run(
    'inspect',
    '--format',
    '{{.HostConfig.ReadonlyRootfs}} {{.HostConfig.Privileged}} {{.HostConfig.CapDrop}}',
    name,
  );
  expect(settings.stdout.trim()).toBe('true false [ALL]');
  for (const [src, file, output] of [
    ['/srijika-orders', binary, 'program'],
    [ca, ca, 'roots'],
  ] as const) {
    const extracted = join(work, output);
    await run('cp', name + ':' + src, extracted);
    const [actual, expected] = await Promise.all([digest(extracted), digest(file)]);
    expect(actual).toBe(expected);
  }
}
