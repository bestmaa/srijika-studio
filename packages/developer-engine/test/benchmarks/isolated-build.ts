import { execFile } from 'node:child_process';
import { copyFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { tools } from '../go-tools.js';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const source = join(root, 'examples/backend-bench');
const compiler = createRequire(join(root, 'packages/cli/package.json')).resolve(
  'esbuild/bin/esbuild',
);
export const orders = Array.from({ length: 4096 }, (_, n) => [
  n + 1,
  (n % 13) + 1,
  ((n * 17) % 2500) + 75,
]);

async function buildGo(work: string) {
  const { env } = tools(work);
  const modules = ['go-queue', 'go-gateways'].map((name) => join(root, 'packages', name));
  await exec('go', ['work', 'init', source, ...modules], { cwd: work, env, timeout: 15000 });
  const file = join(work, 'go-bench');
  await exec('go', ['build', '-mod=readonly', '-trimpath', '-ldflags=-s -w', '-o', file, './cmd'], {
    cwd: source,
    env,
    timeout: 180000,
  });
  return [file];
}
async function buildRust(work: string) {
  const target = resolve(process.env['CARGO_TARGET_DIR'] || join(work, 'target'));
  const keys = [
    'HOME',
    'PATH',
    'CARGO_HOME',
    'RUSTUP_HOME',
    'RUSTUP_TOOLCHAIN',
    'CARGO_NET_OFFLINE',
  ];
  await exec('cargo', ['build', '--release', '--locked', '--target-dir', target], {
    cwd: source,
    env: Object.fromEntries(keys.map((key) => [key, process.env[key]])),
    timeout: 300000,
  });
  // Isolate the running suite from any later builds using a shared target folder.
  const file = join(work, 'rust-bench');
  await copyFile(join(target, 'release', 'srijika-bench'), file);
  return [file];
}
async function buildNode(work: string) {
  const file = join(work, 'bench.mjs');
  await exec(
    compiler,
    [
      'worker.ts',
      '--bundle',
      '--platform=node',
      '--target=node22',
      '--format=esm',
      '--outfile=' + file,
    ],
    { cwd: source, timeout: 30000 },
  );
  return [process.execPath, file];
}
export async function buildIsolated(work: string) {
  const manifest = 'srijika.gateways.json';
  await Promise.all([
    copyFile(join(source, manifest), join(work, manifest)),
    writeFile(join(work, 'orders.json'), JSON.stringify(orders), { flag: 'wx' }),
  ]);
  const typescript = await buildNode(work);
  const go = await buildGo(work);
  const rust = await buildRust(work);
  return { typescript, go, rust };
}
