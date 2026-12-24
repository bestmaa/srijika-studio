import { createHash, randomUUID } from 'node:crypto';
import { open, rename, unlink } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import semver from 'semver';
import { prepareDirectory } from './artifact-store.js';
import { disclosurePolicy, type DisclosurePolicy } from './disclosure.js';
import { parseExtensionManifest } from './extension.js';
import { checkKeys, object, revision } from './extension-validation.js';
import { SrijikaProjectFileSystem as FS } from './project-filesystem.js';
import type { ExtensionPin, InstalledExtension } from './extension-registry.js';

export const lock = 'srijika.extensions.lock.json';
const limit = 1024 * 1024;
const maxLock = 128 * 1024;
export const maxPackages = 32;
export const hash = (value: Uint8Array | string) =>
  createHash('sha256').update(value).digest('hex');

export function checkedPin(value: unknown): ExtensionPin {
  const fields = object(value);
  checkKeys(fields, ['manifest', 'mode', 'sha256']);
  const { mode, sha256 } = fields;
  const manifest = parseExtensionManifest(fields['manifest']);
  if (
    (mode !== 'trusted-js' && mode !== 'wasm') ||
    typeof sha256 !== 'string' ||
    !revision(sha256) ||
    /^(?:srijika|con|prn|aux|nul|com\d|lpt\d)$/.test(manifest.id) ||
    !semver.valid(manifest.version) ||
    manifest.permissions?.some((p) => p !== 'read')
  )
    throw new Error(
      'Incompatible extension pin. Check runtime, permissions, exact version and SHA-256.',
    );
  return {
    manifest: {
      protocol: 1,
      id: manifest.id,
      version: manifest.version,
      capabilities: [...manifest.capabilities].sort(),
      permissions: [...(manifest.permissions ?? [])].sort(),
    },
    mode,
    sha256,
  };
}

export function installed(pin: ExtensionPin): InstalledExtension {
  const suffix = pin.mode === 'wasm' ? '.wasm' : '.mjs';
  return { pin, module: 'extensions/' + pin.manifest.id + '/' + pin.sha256 + suffix };
}

function allowed(policy: DisclosurePolicy, pin: ExtensionPin, file: string) {
  if (
    !policy.allowsPath(file) ||
    !policy.allowsText(pin.manifest.id) ||
    !policy.allowsText(pin.manifest.version)
  )
    throw new Error('Extension withheld by project disclosure rules.');
}

export async function checkPath(fs: FS, policy: DisclosurePolicy, pin: ExtensionPin) {
  const file = installed(pin).module;
  allowed(policy, pin, file);
  for (const folder of ['extensions', 'extensions/' + pin.manifest.id]) {
    if (await fs.isRegularFile(folder + '/srijika.disclosure.json'))
      allowed(await disclosurePolicy(fs.resolve(folder)), pin, file.slice(folder.length + 1));
  }
}

export function checkedBytes(pin: ExtensionPin, data: Uint8Array) {
  if (!(data instanceof Uint8Array) || data.length === 0 || data.length > limit)
    throw new Error('Expected a module of 1 byte to 1 MiB.');
  const bytes = Buffer.from(data);
  if (hash(bytes) !== pin.sha256) throw new Error('Extension integrity mismatch.');
  if (pin.mode === 'wasm') {
    if (bytes.length < 8 || bytes.readUInt32LE(0) !== 0x6d736100 || bytes.readUInt32LE(4) !== 1)
      throw new Error('Expected a WebAssembly version 1 header.');
  } else {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (bytes.includes(0)) throw new Error('Expected a text module.');
  }
  return bytes;
}

async function read(fs: FS, file: string, max: number) {
  if ((await fs.inspectRegularFile(file)).nlink !== 1)
    throw new Error('Refusing a shared extension file.');
  return (await fs.readBytes(file, max)).data;
}

export async function cachedModule(fs: FS, pin: ExtensionPin) {
  const file = installed(pin).module;
  if (await fs.isRegularFile(file)) return checkedBytes(pin, await read(fs, file, limit));
}

export async function readLocal(file: string) {
  const path = resolve(file);
  return read(await FS.open(dirname(path)), basename(path), limit);
}

export interface Entry {
  current: ExtensionPin;
  previous?: ExtensionPin;
}
function parseLock(data: Uint8Array) {
  const raw = object(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)));
  checkKeys(raw, ['version', 'entries']);
  const values: unknown = raw['entries'];
  if (raw['version'] !== 1 || !Array.isArray(values) || values.length > maxPackages)
    throw new Error();
  const entries: Entry[] = [];
  for (const value of values) {
    const row = object(value);
    checkKeys(row, ['current', 'previous']);
    const current = checkedPin(row['current']);
    if (entries.some((e) => e.current.manifest.id === current.manifest.id)) throw new Error();
    if (row['previous'] === undefined) entries.push({ current });
    else {
      const previous = checkedPin(row['previous']);
      if (
        previous.manifest.id !== current.manifest.id ||
        semver.eq(previous.manifest.version, current.manifest.version)
      )
        throw new Error();
      entries.push({ current, previous });
    }
  }
  return entries;
}

export async function snapshot(fs: FS) {
  const policy = await disclosurePolicy(fs.root);
  if (!policy.allowsPath(lock))
    throw new Error('Extension lock withheld by project disclosure rules.');
  const entries: Entry[] = [];
  let revision = '';
  if (await fs.isRegularFile(lock)) {
    const bytes = await read(fs, lock, maxLock);
    try {
      entries.push(...parseLock(bytes));
    } catch {
      throw new Error('Invalid or incompatible extension lock.');
    }
    revision = hash(bytes);
    for (const entry of entries) {
      await checkPath(fs, policy, entry.current);
      if (entry.previous) await checkPath(fs, policy, entry.previous);
    }
  }
  return { revision, policy, entries };
}

async function create(file: string, bytes: Uint8Array) {
  const handle = await open(file, 'wx', 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export async function cacheModule(fs: FS, pin: ExtensionPin, bytes: Uint8Array) {
  if (await cachedModule(fs, pin)) return;
  await prepareDirectory(fs, 'extensions');
  await prepareDirectory(fs, 'extensions/' + pin.manifest.id);
  await create(fs.resolve(installed(pin).module), bytes);
  if (!(await cachedModule(fs, pin))) throw new Error('Extension storage changed.');
}

export async function saveLock(fs: FS, entries: Entry[], before: string) {
  const sorted = [...entries].sort((a, b) =>
    a.current.manifest.id < b.current.manifest.id ? -1 : 1,
  );
  const bytes = Buffer.from(JSON.stringify({ version: 1, entries: sorted }) + '\n');
  if (bytes.length > maxLock) throw new Error('Extension lock size exceeded.');
  const temp = fs.resolve(lock + '.' + randomUUID() + '.tmp');
  try {
    await create(temp, bytes);
    if ((await snapshot(fs)).revision !== before) throw new Error('Extension lock changed.');
    await rename(temp, fs.resolve(lock));
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}

export async function checkRemoval(fs: FS, targets: InstalledExtension[]) {
  const config = 'srijika.providers.json';
  if (!(await fs.isRegularFile(config))) return;
  try {
    const rows: unknown = object(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await read(fs, config, 65536))),
    )['providers'];
    if (!Array.isArray(rows)) throw new Error();
    for (const row of rows) {
      const path = object(row)['module'];
      if (typeof path !== 'string' || targets.some((item) => item.module === path.toLowerCase()))
        throw new Error();
    }
  } catch {
    throw new Error('Unregister the extension from the provider manifest before removal.');
  }
}

export async function removeFiles(fs: FS, targets: InstalledExtension[]) {
  const retained: string[] = [];
  for (const target of targets) {
    try {
      if (await cachedModule(fs, target.pin)) await unlink(fs.resolve(target.module));
    } catch {
      retained.push(target.module);
    }
  }
  return retained;
}
