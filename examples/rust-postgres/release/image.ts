import { execFile } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const [, , source, tag] = process.argv;
if (process.platform !== 'linux' || !source || !tag || !/^[a-z0-9][a-z0-9./:_-]+$/u.test(tag))
  throw new Error('Supply a trusted Linux Orders executable and a local image tag.');

const binary = await realpath(source);
const context = await mkdtemp(join(tmpdir(), 'srijika-runtime-'));
async function stage(file: string, target: string, mode = 0o755) {
  const root = join(context, 'root');
  if (!target.startsWith('/') || target.split('/').includes('..'))
    throw new Error('Expected a system path inside the runtime image.');
  const path = join(root, target);
  await mkdir(dirname(path), { recursive: true });
  // Keep the private build directory closed, but let the runtime user traverse the image.
  for (let dir = dirname(path); dir !== context; dir = dirname(dir)) await chmod(dir, 0o755);
  await copyFile(file, path);
  await chmod(path, mode);
}

try {
  // Inspect only a trusted local release. Keep the workspace and its secrets out of the build context.
  const { stdout } = await exec('ldd', [binary], { env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' } });
  const libraries = new Map<string, string>();
  let loader = false;
  for (const raw of stdout.trim().split('\n')) {
    const line = raw.trim();
    if (/^linux-(?:vdso|gate)/u.test(line)) continue;
    const match =
      /^(?:([A-Za-z0-9_.+-]+) => )?(\/(?:usr\/)?lib(?:64)?\/[A-Za-z0-9_./+-]+) \(0x[a-f0-9]+\)$/iu.exec(
        line,
      );
    if (!match?.[2]) throw new Error('Expected resolved system libraries on a Linux build host.');
    const [, name, path] = match;
    if (!name) loader = true;
    libraries.set(name ? '/lib/' + name : path, path);
  }
  if (!loader) throw new Error('Expected a dynamically linked release.');
  const roots = '/etc/ssl/certs/ca-certificates.crt';
  await Promise.all([
    copyFile(new URL('./Dockerfile', import.meta.url), join(context, 'Dockerfile')),
    stage(binary, '/srijika-orders'),
    stage(roots, roots, 0o644),
    ...Array.from(libraries, ([target, path]) => stage(path, target)),
  ]);
  await exec('docker', ['build', '--network=none', '--tag', tag, context], { timeout: 120_000 });
  console.log('Built ' + tag);
} finally {
  await rm(context, { recursive: true, force: true });
}
