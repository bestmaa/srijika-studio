import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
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

function olderStable(version: string, target: string) {
  const stable = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/u;
  if (!stable.test(version) || !stable.test(target)) return false;
  const current = version.split('.').map(Number);
  const next = target.split('.').map(Number);
  if (![...current, ...next].every(Number.isSafeInteger)) return false;
  const index = current.findIndex((part, i) => part !== next[i]);
  return index !== -1 && current[index]! < next[index]!;
}

// Only an internally consistent older listing can be a propagation delay.
function publishedUrl(file: Artifact, metadata: unknown) {
  const value = metadata as {
    name: string;
    version: string;
    dist: { integrity: string; tarball: string };
  } | null;
  assert(value?.name === file.name, 'Registry name mismatch for ' + file.name);
  const { version, dist } = value;
  assert(typeof version === 'string', 'Invalid registry version for ' + file.name);
  const older = olderStable(version, file.version);
  assert(older || version === file.version, 'Unexpected registry version for ' + file.name);
  const url = registry + file.name + '/-/' + file.name.split('/').at(-1) + '-' + version + '.tgz';
  assert(dist?.tarball === url, 'Registry URL mismatch for ' + file.name);
  if (older) {
    assert(
      typeof dist.integrity === 'string' &&
        /^sha512-[A-Za-z0-9+/]{85}[AQgw]==$/u.test(dist.integrity),
      'Invalid registry integrity for ' + file.name,
    );
    return undefined;
  }
  assert(dist.integrity === file.integrity, 'Registry checksum mismatch for ' + file.name);
  return url;
}

export function checkPublished(file: Artifact, metadata: unknown) {
  const url = publishedUrl(file, metadata);
  assert(url, 'Registry version mismatch for ' + file.name);
  return url;
}

type RegistryOptions = {
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

const registryBudget = 600_000;
const registryInterval = 15_000;

function registryReader(request: typeof fetch, now: () => number) {
  const started = now();
  function remaining() {
    const left = registryBudget - Math.ceil(now() - started);
    assert(left > 0, 'Timed out waiting for registry propagation');
    return left;
  }
  async function get(url: string) {
    const response = await request(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(Math.min(60_000, remaining())),
    });
    if (response.status === 200) return response;
    await response.body?.cancel();
    assert(response.status === 404, 'Unexpected registry HTTP status ' + response.status);
    return undefined;
  }
  return { get, remaining };
}

async function download(file: Artifact, { get }: ReturnType<typeof registryReader>) {
  const listing = await get(registry + file.name + '/latest');
  if (!listing) return;
  const metadata: unknown = await listing.json().catch(() => {
    throw new Error('Invalid registry metadata for ' + file.name);
  });
  const url = publishedUrl(file, metadata);
  if (!url) return;
  const response = await get(url);
  if (!response) return;
  const bytes = Buffer.from(await response.arrayBuffer());
  verifyBytes(file, bytes);
  return bytes;
}

export async function fromRegistry(
  files: Artifact[],
  directory: string,
  { fetch: request = fetch, now = () => performance.now(), sleep = delay }: RegistryOptions = {},
) {
  const reader = registryReader(request, now);
  const downloads = new Map<Artifact, Buffer>();
  const pending = () => files.filter((file) => !downloads.has(file));
  for (let round = 0; round < registryBudget / registryInterval; round++) {
    for (const file of pending()) {
      const bytes = await download(file, reader);
      if (bytes) downloads.set(file, bytes);
    }
    const left = reader.remaining();
    const missing = pending().map((file) => file.name + '@' + file.version);
    if (!missing.length) break;
    const elapsed = Math.floor((registryBudget - left) / 1000);
    console.log('Waiting for ' + missing.join(', ') + ' after ' + elapsed + 's');
    await sleep(Math.min(left, registryInterval));
  }
  assert(!pending().length, 'Timed out waiting for registry propagation');
  for (const file of files)
    await writeFile(join(directory, file.filename), downloads.get(file)!, { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await pack();
