import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, realpath, readdir, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const source = fileURLToPath(new URL('../', import.meta.url));
const exec = promisify(execFile);
export const tools = ['typescript@6.0.3', '@types/node@22.19.21', 'radix3@1.1.2'];
export async function installCandidate(root: string, archives?: string[]) {
  assert.deepEqual(await readdir(root), []);
  const windows = process.platform === 'win32';
  const env = {
    ...(windows && {
      USERPROFILE: process.env['USERPROFILE'],
      SystemRoot: process.env['SystemRoot'],
      LOCALAPPDATA: process.env['LOCALAPPDATA'],
      TEMP: process.env['TEMP'],
    }),
    PATH: process.env['PATH'],
    HOME: process.env['HOME'],
    npm_config_userconfig: join(root, '.npmrc'),
    ...(process.env['npm_config_offline'] === 'true' && { npm_config_offline: 'true' }),
  };
  function npm(args: string[], cwd: string, timeout: number) {
    const options = { cwd, env, timeout };
    if (!windows) return exec('npm', args, options);
    const entry = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    return exec(process.execPath, [entry, ...args], options);
  }
  await writeFile(join(root, 'package.json'), JSON.stringify({ private: true, type: 'module' }), {
    flag: 'wx',
  });
  if (!archives) {
    await npm(['pack', '--offline', '--ignore-scripts', '--pack-destination', root], source, 60000);
    const files = (await readdir(root)).filter((file) => file.endsWith('.tgz'));
    assert.equal(files.length, 1);
    archives = [join(root, files[0]!)];
  }
  const archive = archives[0]!;
  await npm(
    [
      'install',
      '--prefix',
      root,
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--omit=optional',
      '--save-exact',
      ...archives,
      ...tools,
    ],
    root,
    180000,
  );
  const installed = join(root, 'node_modules/@srijika/cli');
  assert.equal(await realpath(installed), installed);
  const manifest = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8')) as {
    name: string;
    version: string;
    bin: { srijika: string };
    exports: Record<string, unknown>;
  };
  assert.equal(manifest.name, '@srijika/cli');
  assert(Object.hasOwn(manifest.exports, './adapter-test'));
  assert(Object.hasOwn(manifest.exports, './extension'));
  assert(Object.hasOwn(manifest.exports, './extension-test'));
  const cli = join(installed, manifest.bin.srijika);
  assert.deepEqual(await readFile(cli), await readFile(join(source, manifest.bin.srijika)));
  const { stdout } = await exec(process.execPath, [cli, '--version'], {
    cwd: root,
    env,
    timeout: 30000,
  });
  assert.equal(stdout.trim(), manifest.version);
  await Promise.all(
    ['native', 'managed', 'adapter', 'upgrade'].map((folder) => mkdir(join(root, folder))),
  );
  console.log(
    'Verified packed CLI',
    manifest.version,
    'sha256',
    createHash('sha256')
      .update(await readFile(archive))
      .digest('hex'),
  );
  return cli;
}
