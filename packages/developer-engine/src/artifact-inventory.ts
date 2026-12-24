import { availableBytes, storagePolicy } from './artifact-policy.js';
import { opendir } from 'node:fs/promises';
import { compareText, digest } from './backend/impact.js';
import { disclosurePolicy } from './disclosure.js';
import { SrijikaProjectFileSystem } from './project-filesystem.js';
import { artifactProof, checkArtifactParents } from './artifact-proof.js';
import {
  artifactKind,
  artifactStore,
  base,
  exists,
  kinds,
  leaseName,
  missing,
  projectIdentity,
  receipt,
  type ArtifactKind,
  type FS,
} from './artifact-store.js';

export interface InventoryOptions {
  maxBytes?: number;
  minAgeDays?: number;
}

type Owned = Awaited<ReturnType<typeof artifactProof>> & {
  directory: string;
  kind: ArtifactKind;
  lastUsed: number;
  ageDays: number;
  reproducible: true;
  excluded: boolean;
};

async function children(fs: FS, path: string) {
  try {
    await fs.inspectDirectory(path);
    const dir = await opendir(fs.resolve(path));
    const entries = [];
    for await (const entry of dir) {
      if (entries.length >= 1024) throw new Error('Artifact inventory exceeds 1024 entries.');
      entries.push(entry);
    }
    return entries.sort((a, b) => compareText(a.name, b.name));
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

export async function artifactInventory(root: string, options: InventoryOptions = {}) {
  return scanArtifacts(root, options, new Set());
}

export async function scanArtifacts(
  root: string,
  options: InventoryOptions,
  leases: ReadonlySet<string>,
) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const settings = await storagePolicy(fs);
  const maxBytes = options.maxBytes ?? settings.maxBytes;
  const minAgeDays = options.minAgeDays ?? settings.minAgeDays ?? 30;
  if (minAgeDays < (settings.minAgeDays ?? 0))
    throw new Error('Respect the project retention window.');
  if (
    !Number.isSafeInteger(minAgeDays) ||
    minAgeDays < 0 ||
    (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 0))
  )
    throw new Error('Choose nonnegative whole days and bytes.');
  const project = await projectIdentity(fs);
  const policy = await disclosurePolicy(root);
  const store = await artifactStore(fs);
  const managed = !!store && (await exists(store, 'active-worktree.json'));
  const owned: Owned[] = [];
  const protectedPaths: { path: string; reason: string }[] = [];
  const now = Date.now();
  let count = 0;
  const protect = (path: string, reason: string) => {
    if (protectedPaths.length >= 2048) throw new Error('Too many protected artifact paths.');
    protectedPaths.push({ path: policy.allowsPath(path) ? path : '[withheld]', reason });
  };
  for (const entry of await children(fs, '.')) {
    if (entry.name !== '.srijika' && (entry.isDirectory() || entry.isSymbolicLink()))
      protect(entry.name, 'outside ownership scope');
  }
  for (const group of await children(fs, base)) {
    const prefix = base + '/' + group.name;
    if (!group.isDirectory() || !kinds.some((kind) => kind === group.name)) {
      protect(prefix, 'unowned');
      continue;
    }
    for (const entry of await children(fs, prefix)) {
      const directory = prefix + '/' + entry.name;
      if (!entry.isDirectory() || !store) {
        protect(directory, 'unowned or linked');
        continue;
      }
      try {
        const kind = artifactKind(directory);
        const busy = () => !leases.has(directory) && exists(store, leaseName(directory));
        if (await busy()) {
          protect(directory, 'active lease');
          continue;
        }
        const row = await receipt(store, directory);
        if (!row || row.project !== project) {
          protect(directory, 'missing ownership receipt');
          continue;
        }
        await checkArtifactParents(fs, directory);
        const current = await artifactProof(fs, directory, policy);
        if (
          row.proof !== current.proof ||
          row.bytes !== current.bytes ||
          (await busy()) ||
          (await receipt(store, directory))?.lastUsed !== row.lastUsed
        )
          throw new Error('Changed artifact.');
        count += current.files.length;
        owned.push({
          directory,
          kind,
          lastUsed: row.lastUsed,
          ageDays: Math.floor((now - row.lastUsed) / 86400000),
          reproducible: true,
          excluded: managed || (settings.exclude?.includes(directory) ?? false),
          ...current,
        });
      } catch {
        protect(directory, 'unverified, changed or protected content');
      }
      if (count > 4096 || owned.length > 512)
        throw new Error('Artifact inventory exceeds 512 outputs or 4096 files.');
    }
  }
  if (
    (await projectIdentity(fs)) !== project ||
    (await disclosurePolicy(root)).revision !== policy.revision
  )
    throw new Error('Artifact inventory changed. Repeat the preview.');
  owned.sort((a, b) => a.lastUsed - b.lastUsed || compareText(a.directory, b.directory));
  const seen = new Map<string, string>();
  const duplicates = [];
  let bytes = 0,
    allocated: number | null = 0;
  for (const artifact of owned) {
    bytes += artifact.bytes;
    for (const file of artifact.files) {
      if (file.allocatedBytes === null) allocated = null;
      else if (allocated !== null) allocated += file.allocatedBytes;
      const path = artifact.directory + '/' + file.name;
      const key = file.bytes + ':' + file.content;
      const first = seen.get(key);
      if (first) duplicates.push({ first, path, bytes: file.bytes });
      else seen.set(key, path);
    }
  }
  const selected: string[] = [];
  let plannedBytes = 0,
    reclaimableBytes: number | null = 0;
  for (const artifact of owned) {
    if (
      artifact.excluded ||
      artifact.ageDays < minAgeDays ||
      (maxBytes !== undefined && bytes - plannedBytes <= maxBytes)
    )
      continue;
    selected.push(artifact.directory);
    plannedBytes += artifact.bytes;
    for (const file of artifact.files) {
      if (file.allocatedBytes === null) reclaimableBytes = null;
      else if (reclaimableBytes !== null) reclaimableBytes += file.allocatedBytes;
    }
  }
  const revision = digest(
    JSON.stringify([
      project,
      policy.revision,
      settings.revision,
      minAgeDays,
      maxBytes,
      owned,
      protectedPaths,
      selected,
    ]),
  );
  const freeBytes = await availableBytes(fs.root);
  if ((await storagePolicy(fs)).revision !== settings.revision)
    throw new Error('Storage policy changed. Repeat the preview.');
  return {
    version: 1,
    ...(settings.revision && { freeBytes }),
    lowSpace: freeBytes <= (settings.minFreeBytes ?? 0) + (settings.buildBytes ?? 0),
    revision,
    minAgeDays,
    maxBytes: maxBytes ?? null,
    bytes,
    allocatedBytes: allocated,
    overBudgetBytes: maxBytes === undefined ? null : Math.max(0, bytes - maxBytes),
    owned,
    protected: protectedPaths,
    duplicates,
    selected,
    plannedBytes,
    reclaimableBytes,
    remainingBytes: bytes - plannedBytes,
  };
}
