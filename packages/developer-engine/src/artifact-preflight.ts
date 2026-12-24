import { artifactInventory } from './artifact-inventory.js';
import { availableBytes, storagePolicy } from './artifact-policy.js';
import { artifactStore, exists } from './artifact-store.js';
import { SrijikaProjectFileSystem } from './project-filesystem.js';

export async function storagePreflight(root: string, estimate?: number): Promise<void> {
  const fs = await SrijikaProjectFileSystem.open(root);
  const policy = await storagePolicy(fs);
  const store = await artifactStore(fs);
  if (store && (await exists(store, 'cleanup.json')))
    throw new Error('Resolve pending artifact recovery before building.');
  const bytes = Math.max(estimate ?? 0, policy.buildBytes ?? 0);
  if (estimate !== undefined && (!Number.isSafeInteger(estimate) || estimate < 0))
    throw new Error('Choose a nonnegative build estimate.');
  if ((policy.maxBytes !== undefined || policy.minFreeBytes !== undefined) && bytes === 0)
    throw new Error('Supply a positive build estimate or set buildBytes before building.');
  if (policy.maxBytes !== undefined) {
    const report = await artifactInventory(root);
    if (report.protected.some((item) => item.reason !== 'outside ownership scope'))
      throw new Error('Cannot verify the quota while artifact outputs are active or unverified.');
    if (bytes > policy.maxBytes - report.bytes)
      throw new Error('Build would exceed the local artifact quota.');
  }
  if (bytes >= (await availableBytes(fs.root)) - (policy.minFreeBytes ?? 0))
    throw new Error('Insufficient free storage for this build and its reserve.');
}
