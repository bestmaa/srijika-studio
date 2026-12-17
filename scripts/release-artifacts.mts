import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
export const root = resolve(import.meta.dirname, '..');
export const bundles = join(root, 'release-bundles/npm');
const names = ['@srijika/cli', '@srijika/mcp-server', 'create-srijika', '@srijika/native'];
export type Artifact = {
  name: string;
  version: string;
  filename: string;
  sha256: string;
  integrity: string;
};

export function hash(bytes: Buffer | string) {
  return {
    sha256: createHash('sha256').update(bytes).digest('hex'),
    integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
  };
}

export function expected(name: string, version: string) {
  assert(names.includes(name), 'Unknown package');
  assert.match(version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u);
  return {
    name,
    version,
    filename: name.replace('@', '').replace('/', '-') + '-' + version + '.tgz',
  };
}

export function verifyBytes(file: Artifact, bytes: Buffer) {
  assert.deepEqual(file, { ...expected(file.name, file.version), ...hash(bytes) }, file.filename);
}

export async function manifest(directory = bundles) {
  const source = JSON.parse(await readFile(join(root, 'packages/cli/package.json'), 'utf8')) as {
    version: string;
  };
  return Promise.all(
    names.map(async (name) => {
      const file = expected(name, source.version);
      const bytes = await readFile(join(directory, file.filename));
      return { ...file, ...hash(bytes) };
    }),
  );
}

export async function verified(directory = bundles, checksum?: string) {
  const bytes = await readFile(join(directory, 'artifacts.json'));
  const files = await manifest(directory);
  assert.deepEqual(
    JSON.parse(bytes.toString()),
    files,
    'Archives differ from the recorded checksums',
  );
  if (checksum !== undefined) {
    assert.match(checksum, /^[0-9a-f]{64}$/u);
    assert.equal(hash(bytes).sha256, checksum, 'Release differs from tested candidate');
  }
  return files;
}

async function pack() {
  await mkdir(bundles, { recursive: true });
  const versions = new Set<string>();
  for (const name of names) {
    const cwd = join(root, 'packages', name.replace('@srijika/', ''));
    const { stdout } = await exec(
      'npm',
      ['pack', '--ignore-scripts', '--offline', '--pack-destination', bundles, '--json'],
      {
        cwd,
        timeout: 60000,
        maxBuffer: 8 * 1024 * 1024,
      },
    );
    const report = JSON.parse(stdout) as
      | { name: string; version: string; filename: string; integrity: string }[]
      | Record<string, { name: string; version: string; filename: string; integrity: string }>;
    const [item] = Object.values(report);
    assert(item && item.name === name);
    versions.add(item.version);
    assert.equal(item.filename, expected(name, item.version).filename);
    const bytes = await readFile(join(bundles, item.filename));
    assert.equal(hash(bytes).integrity, item.integrity);
  }
  assert.equal(versions.size, 1, 'Mixed package versions');
  const files = await manifest();
  const json = JSON.stringify(files, null, 2) + '\n';
  await writeFile(join(bundles, 'artifacts.json'), json);
  await verified(bundles, hash(json).sha256);
  console.log(json);
  console.log('Release manifest SHA-256', hash(json).sha256);
}

const registry = 'https://registry.npmjs.org/';
// npm 11 returns the integrity string. npm 12 wraps the exact version in a list.
export function checkExisting(file: Artifact, stdout: string) {
  const value: unknown = JSON.parse(stdout);
  const exact = Array.isArray(value) && value.length === 1 ? (value[0] as unknown) : value;
  assert.equal(
    exact,
    file.integrity,
    'Published package differs from the verified candidate for ' + file.name + '@' + file.version,
  );
}

export function checkPublished(file: Artifact, metadata: unknown) {
  const url =
    registry + file.name + '/-/' + file.name.split('/').at(-1) + '-' + file.version + '.tgz';
  const value = metadata as {
    name: string;
    version: string;
    dist: { integrity: string; tarball: string };
  };
  assert.equal(value.name, file.name);
  assert.equal(value.version, file.version);
  assert.equal(value.dist.integrity, file.integrity, 'Registry checksum mismatch for ' + file.name);
  assert.equal(value.dist.tarball, url);
  return url;
}

async function get(location: string) {
  const response = await fetch(location, { redirect: 'error', signal: AbortSignal.timeout(60000) });
  assert.equal(response.status, 200, location);
  return response;
}

export async function fromRegistry(files: Artifact[], directory: string) {
  await Promise.all(
    files.map(async (file) => {
      const metadata: unknown = await (await get(registry + file.name + '/latest')).json();
      const url = checkPublished(file, metadata);
      const bytes = Buffer.from(await (await get(url)).arrayBuffer());
      verifyBytes(file, bytes);
      await writeFile(join(directory, file.filename), bytes, { flag: 'wx' });
    }),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await pack();
