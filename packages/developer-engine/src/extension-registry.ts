import semver from 'semver';
import { projectIdentity } from './artifact-store.js';
import type { ExtensionManifest, ExtensionPermission, ExtensionCapability } from './extension.js';
import type { ExtensionMode } from './extension-runtime.js';
import { slug } from './extension-validation.js';
import { disclosurePolicy } from './disclosure.js';
import { withWriter } from './local/usage-store.js';
import { SrijikaProjectFileSystem as FS } from './project-filesystem.js';
import {
  checkPath,
  installed,
  checkedBytes,
  checkedPin,
  cachedModule,
  cacheModule,
  checkRemoval,
  hash,
  lock,
  maxPackages,
  readLocal,
  removeFiles,
  saveLock,
  snapshot,
  type Entry,
} from './extension-registry-store.js';

export interface ExtensionPin {
  manifest: ExtensionManifest;
  mode: ExtensionMode;
  sha256: string;
}

export type ExtensionSource =
  | { kind: 'local'; file: string }
  | {
      kind: 'private';
      read: (
        key: Readonly<{ id: string; version: string; sha256: string }>,
        signal: AbortSignal,
      ) => Promise<Uint8Array>;
    };

export interface ResolvedExtension {
  pin: ExtensionPin;
  origin: 'cache' | 'private' | 'local';
  bytes: Uint8Array;
}
export interface InstalledExtension {
  pin: ExtensionPin;
  module: string;
}
export interface ExtensionListing {
  current: InstalledExtension;
  previous: InstalledExtension | null;
  available: boolean;
}
export type ExtensionChange =
  { action: 'install'; package: ResolvedExtension } | { action: 'rollback' | 'remove'; id: string };

export interface ExtensionReview {
  review: string;
  action: 'install' | 'upgrade' | 'restore' | 'rollback' | 'remove';
  current: InstalledExtension | null;
  next: InstalledExtension | null;
  permissions: { added: ExtensionPermission[]; removed: ExtensionPermission[] };
  capabilities: { added: ExtensionCapability[]; removed: ExtensionCapability[] };
  remove: InstalledExtension[];
}

async function fromSource(pin: ExtensionPin, source: ExtensionSource) {
  const control = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (source.kind === 'local') return await readLocal(source.file);
    if (source.kind !== 'private') throw new Error();
    const { id, version } = pin.manifest;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        control.abort();
        reject(new Error());
      }, 10000);
    });
    return await Promise.race([
      source.read({ id, version, sha256: pin.sha256 }, control.signal),
      timeout,
    ]);
  } catch {
    // Source errors may include private endpoint names, credentials or filesystem paths.
    throw new Error('Extension source unavailable.');
  } finally {
    clearTimeout(timer);
  }
}

/** The only operation that can call a host-provided registry. No discovery or redirects. */
export async function resolveExtension(
  root: string,
  input: ExtensionPin,
  source?: ExtensionSource,
): Promise<ResolvedExtension> {
  const pin = checkedPin(input);
  const fs = await FS.open(root);
  await checkPath(fs, await disclosurePolicy(fs.root), pin);
  const cached = await cachedModule(fs, pin);
  if (cached) return { pin, origin: 'cache', bytes: cached };
  if (!source) throw new Error('Extension unavailable offline. Supply an explicit source.');
  const origin = source.kind;
  return { pin, origin, bytes: checkedBytes(pin, await fromSource(pin, source)) };
}

export async function listInstalledExtensions(root: string): Promise<ExtensionListing[]> {
  const fs = await FS.open(root);
  const { entries } = await snapshot(fs);
  const result: ExtensionListing[] = [];
  for (const entry of entries) {
    const { current, previous } = entry;
    result.push({
      current: installed(current),
      previous: previous ? installed(previous) : null,
      available: Boolean(await cachedModule(fs, current)),
    });
  }
  return result;
}

function diff<T>(before: readonly T[] = [], after: readonly T[] = []) {
  return {
    added: after.filter((p) => !before.includes(p)),
    removed: before.filter((p) => !after.includes(p)),
  };
}

function unpack(change: ExtensionChange) {
  if (change.action === 'install') {
    const pin = checkedPin(change.package.pin);
    return {
      action: change.action,
      id: pin.manifest.id,
      pin,
      bytes: checkedBytes(pin, change.package.bytes),
    };
  }
  if ((change.action !== 'remove' && change.action !== 'rollback') || !slug(change.id))
    throw new Error('Unknown extension change.');
  return { action: change.action, id: change.id };
}

async function plan(fs: FS, input: ReturnType<typeof unpack>) {
  const project = await projectIdentity(fs);
  const { revision, entries, policy } = await snapshot(fs);
  const entry = entries.find((e) => e.current.manifest.id === input.id);
  const current = entry ? installed(entry.current) : null;
  const nextEntries = entries.filter((e) => e !== entry);

  let action: ExtensionReview['action'] = input.action;
  let next: InstalledExtension | null = null;
  if (input.action === 'install') {
    const pin = input.pin;
    if (entries.length === maxPackages && !entry) throw new Error('Extension limit reached.');
    await checkPath(fs, policy, pin);
    await cachedModule(fs, pin);
    let replacement: Entry = { current: pin };
    if (entry) {
      if (JSON.stringify(pin) === JSON.stringify(entry.current)) {
        action = 'restore';
        replacement = entry;
      } else {
        if (!semver.gt(pin.manifest.version, entry.current.manifest.version))
          throw new Error('Use a newer version or roll back to the previous pin.');
        if (!(await cachedModule(fs, entry.current)))
          throw new Error('Restore the current module before upgrading.');
        if (
          entry.previous &&
          semver.eq(pin.manifest.version, entry.previous.manifest.version) &&
          JSON.stringify(pin) !== JSON.stringify(entry.previous)
        )
          throw new Error('Conflicting previous pin.');
        action = 'upgrade';
        replacement.previous = entry.current;
      }
    }
    nextEntries.push(replacement);
    next = installed(pin);
  } else if (!entry) {
    throw new Error('Extension is not installed.');
  } else if (input.action === 'rollback') {
    if (!entry.previous || !(await cachedModule(fs, entry.previous)))
      throw new Error('Previous extension unavailable.');
    next = installed(entry.previous);
    nextEntries.push({ current: entry.previous, previous: entry.current });
  }
  // Retain one rollback target. Several releases can intentionally share a module.
  const remove: InstalledExtension[] = [];
  const replacement = nextEntries.find((row) => row.current.manifest.id === input.id);
  for (const candidate of [entry?.current, entry?.previous]) {
    if (!candidate) continue;
    const item = installed(candidate);
    if (
      [replacement?.current, replacement?.previous].some(
        (value) => value && installed(value).module === item.module,
      )
    )
      continue;
    if (!remove.some((value) => value.module === item.module)) remove.push(item);
  }
  if (remove.length) await checkRemoval(fs, remove);
  const before = current?.pin.manifest,
    after = next?.pin.manifest;
  const request = {
    action,
    current,
    next,
    remove,
    permissions: diff(before?.permissions, after?.permissions),
    capabilities: diff(before?.capabilities, after?.capabilities),
  };
  const review = hash(
    JSON.stringify(['extension-change-v1', project, revision, policy.revision, request]),
  );
  return { report: { ...request, review }, revision, nextEntries };
}

export async function previewExtensionChange(
  root: string,
  change: ExtensionChange,
): Promise<ExtensionReview> {
  const input = unpack(change);
  return (await plan(await FS.open(root), input)).report;
}

export async function applyExtensionChange(
  root: string,
  change: ExtensionChange,
  review: string,
): Promise<{ report: ExtensionReview; retained: string[] }> {
  const input = unpack(change);
  const fs = await FS.open(root);
  return withWriter(
    fs.resolve(lock),
    async () => {
      const { report, revision, nextEntries } = await plan(fs, input);
      if (report.review !== review) throw new Error('Extension review changed. Preview again.');
      if (input.pin && input.bytes) await cacheModule(fs, input.pin, input.bytes);
      if ((await plan(fs, input)).report.review !== review)
        throw new Error('Extension review changed. Preview again.');
      await saveLock(fs, nextEntries, revision);
      return { report, retained: await removeFiles(fs, report.remove) };
    },
    'Extension registry',
  );
}
