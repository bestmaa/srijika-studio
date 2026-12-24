import { createHash } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { compareText, digest } from './backend/impact.js';
import { type DisclosurePolicy } from './disclosure.js';
import {
  artifactKind,
  exists,
  prepareDirectory,
  type ArtifactKind,
  type FS,
} from './artifact-store.js';

const names: Record<ArtifactKind, RegExp> = {
  web: /^(?:index\.html|bundle(?:\.[a-f0-9]{8,64})?\.(?:js|css|mjs))$/,
  cargo: /^(?:program(?:\.exe)?|[a-zA-Z0-9_-]{1,128}\.(?:rlib|rmeta|o))$/,
  test: /^(?:results\.json|coverage\.json|junit\.xml|report\.html)$/,
  cache: /^(?:archive\.bin|metadata\.json)$/,
};

export async function checkArtifactParents(fs: FS, directory: string, create = false) {
  const kind = artifactKind(directory);
  for (const parent of ['.srijika', '.srijika/artifacts', '.srijika/artifacts/' + kind]) {
    if (create) await prepareDirectory(fs, parent);
    else await fs.inspectDirectory(parent);
    for (const marker of [
      'srijika.workspace.json',
      'srijika.config.json',
      'srijika.browser.json',
      'srijika.database.json',
      'Cargo.toml',
      'package.json',
      '.git',
    ]) {
      if (await exists(fs, parent + '/' + marker))
        throw new Error('Nested project in artifact storage.');
    }
  }
}

function identity(stat: BigIntStats) {
  if (!stat.ino) throw new Error('Missing file identity.');
  return [stat.dev, stat.ino, stat.birthtimeNs].join('/');
}
function stamp(stat: BigIntStats) {
  if (!stat.isFile() || stat.nlink !== 1n) throw new Error('Protected shared or special file.');
  return [identity(stat), stat.mode, stat.ctimeNs, stat.mtimeNs, stat.size, stat.blocks].join('/');
}

async function fingerprint(fs: FS, path: string, device: bigint, buffer: Buffer) {
  const absolute = fs.resolve(path);
  await fs.inspectRegularFile(path);
  const initial = await lstat(absolute, { bigint: true });
  if (initial.dev !== device || initial.size > 16n * 1024n ** 3n)
    throw new Error('Unsupported artifact size or device.');
  const fingerprint = stamp(initial);
  const handle = await open(
    absolute,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const verify = (stats: BigIntStats) => {
      if (stamp(stats) !== fingerprint) throw new Error('Artifact changed while reading.');
    };
    verify(await handle.stat({ bigint: true }));
    const bytes = Number(initial.size);
    const hash = createHash('sha256');
    let offset = 0;
    while (offset < bytes) {
      const { bytesRead } = await handle.read(
        buffer,
        0,
        Math.min(buffer.length, bytes - offset),
        offset,
      );
      if (!bytesRead) throw new Error('Short artifact read.');
      hash.update(buffer.subarray(0, bytesRead));
      offset += bytesRead;
    }
    verify(await handle.stat({ bigint: true }));
    await fs.inspectRegularFile(path);
    verify(await lstat(absolute, { bigint: true }));
    const allocatedBytes =
      typeof initial.blocks === 'bigint' && initial.blocks >= 0n && process.platform !== 'win32'
        ? Number(initial.blocks) * 512
        : null;
    return { identity: digest(fingerprint), bytes, allocatedBytes, content: hash.digest('hex') };
  } finally {
    await handle.close();
  }
}

// A lease only coordinates participating clients. Recheck the entire output
// against the original receipt even while the lease is held.
export async function artifactProof(
  fs: FS,
  directory: string,
  policy: DisclosurePolicy,
  kind = artifactKind(directory),
  partial = false,
) {
  if (!policy.allowsPath(directory)) throw new Error('Withheld output.');
  await fs.inspectDirectory(directory);
  const root = await lstat(fs.resolve(directory), { bigint: true });
  if (!root.isDirectory() || root.dev !== (await lstat(fs.root, { bigint: true })).dev)
    throw new Error('Unsupported artifact mount.');
  const entries = (await fs.readDirectory(directory, { maximumEntries: 128 })).sort((a, b) =>
    compareText(a.name, b.name),
  );
  if (!partial && (!entries.length || (kind === 'cache' && entries.length !== 2)))
    throw new Error('Incomplete artifact.');
  const clientNames = /^client\.(?:mjs|d\.mts)$/u;
  const wasmClient =
    kind === 'web' &&
    /^wasm-[a-f0-9]{64}$/u.test(directory.split('/').at(-1) ?? '') &&
    entries.some((entry) => clientNames.test(entry.name));
  const allowedNames = wasmClient ? clientNames : names[kind];
  if (!partial && wasmClient && entries.length !== 2)
    throw new Error('Incomplete WebAssembly client.');
  const files = [];
  let bytes = 0;
  const buffer = Buffer.allocUnsafe(128 * 1024);
  for (const entry of entries) {
    const path = directory + '/' + entry.name;
    if (!entry.isFile() || !allowedNames.test(entry.name) || !policy.allowsPath(path))
      throw new Error('Protected content in artifact output.');
    const details = await fingerprint(fs, path, root.dev, buffer);
    files.push({ name: entry.name, ...details });
    bytes += details.bytes;
  }
  const after = await lstat(fs.resolve(directory), { bigint: true });
  if (
    identity(root) !== identity(after) ||
    root.ctimeNs !== after.ctimeNs ||
    root.mtimeNs !== after.mtimeNs
  )
    throw new Error('Artifact directory changed.');
  const proof = digest(JSON.stringify([identity(root), String(root.mtimeNs), kind, files]));
  return { proof, bytes, files, directoryId: digest(identity(root)) };
}

export async function verifyRemoval(
  fs: FS,
  directory: string,
  directoryId: string,
  file: { name: string; identity: string; content: string },
) {
  await fs.inspectDirectory(directory);
  const root = await lstat(fs.resolve(directory), { bigint: true });
  if (!root.isDirectory() || digest(identity(root)) !== directoryId)
    throw new Error('Staged directory changed.');
  const current = await fingerprint(
    fs,
    directory + '/' + file.name,
    root.dev,
    Buffer.allocUnsafe(128 * 1024),
  );
  if (current.identity !== file.identity || current.content !== file.content)
    throw new Error('Staged file changed.');
}
