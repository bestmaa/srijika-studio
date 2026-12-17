import { execFile } from 'node:child_process';
import { chmod, copyFile, lstat, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const [, , source, tag] = process.argv;
if (
  process.platform !== 'linux' ||
  process.argv.length !== 4 ||
  !source ||
  !tag ||
  !/^[a-z0-9][a-z0-9./:_-]+$/u.test(tag)
)
  throw new Error('Supply a trusted Linux Orders executable and a local image tag.');

const info = await lstat(source);
if (!info.isFile() || !(info.mode & 0o111)) throw new Error('Expected a regular executable file.');

async function checkStatic(file: string) {
  const env = {
    PATH: process.env['PATH'],
    GOROOT: process.env['GOROOT'],
    GOTOOLCHAIN: 'local',
    GOENV: 'off',
    GOWORK: 'off',
    LC_ALL: 'C',
  };
  const options = { env, timeout: 10000 };
  const [build, elf] = await Promise.all([
    exec('go', ['version', '-m', file], options),
    exec('readelf', ['-W', '-l', '-d', file], options),
  ]);
  const lines = build.stdout.split('\n');
  if (
    !lines.includes('\tbuild\tCGO_ENABLED=0') ||
    !lines.includes('\tbuild\tGOOS=linux') ||
    /\bINTERP\b|\(NEEDED\)/u.test(elf.stdout)
  )
    throw new Error('Build a static Linux release with CGO_ENABLED=0.');
}

// Only the staged executable, public trust roots and Dockerfile enter the build context.
const context = await mkdtemp(join(tmpdir(), 'srijika-go-runtime-'));
try {
  const binary = join(context, 'orders');
  const roots = join(context, 'ca-certificates.crt');
  await copyFile(source, binary);
  await checkStatic(binary);
  await copyFile('/etc/ssl/certs/ca-certificates.crt', roots);
  await copyFile(new URL('./Dockerfile', import.meta.url), join(context, 'Dockerfile'));
  await Promise.all([chmod(binary, 0o555), chmod(roots, 0o444)]);
  await exec('docker', ['build', '--network=none', '--tag', tag, context], { timeout: 120_000 });
  console.log('Built ' + tag);
} finally {
  await rm(context, { recursive: true, force: true });
}
