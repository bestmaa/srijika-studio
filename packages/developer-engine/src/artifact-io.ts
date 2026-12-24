import { storagePreflight } from './artifact-preflight.js';
import { storagePolicy } from './artifact-policy.js';
import { lstat, mkdir } from 'node:fs/promises';
import { disclosurePolicy } from './disclosure.js';
import { SrijikaProjectFileSystem } from './project-filesystem.js';
import { artifactProof, checkArtifactParents } from './artifact-proof.js';
import {
  artifactKind,
  artifactStore,
  exists,
  projectIdentity,
  receipt,
  saveReceipt,
  withArtifactLease,
  type ArtifactKind,
} from './artifact-store.js';

export async function withArtifactBuild<T>(
  root: string,
  directory: string,
  kind: ArtifactKind,
  build: () => Promise<T>,
  estimate?: number,
): Promise<T> {
  if (artifactKind(directory) !== kind)
    throw new Error('Artifact kind does not match the output path.');
  const fs = await SrijikaProjectFileSystem.open(root);
  const project = await projectIdentity(fs);
  const policy = await disclosurePolicy(root);
  if (!policy.allowsPath(directory)) throw new Error('Withheld output.');
  const store = await artifactStore(fs, true);
  if (!store) throw new Error('Artifact state unavailable.');
  const run = () =>
    withArtifactLease(store, directory, async () => {
      await storagePreflight(root, estimate);
      await checkArtifactParents(fs, directory, true);
      const path = fs.resolve(directory);
      await mkdir(path, { mode: 0o700 });
      const created = await lstat(path, { bigint: true });
      const result = await build();
      await checkArtifactParents(fs, directory);
      const { proof, bytes } = await artifactProof(fs, directory, await disclosurePolicy(root));
      const current = await lstat(path, { bigint: true });
      if (
        (await projectIdentity(fs)) !== project ||
        current.dev !== created.dev ||
        current.ino !== created.ino ||
        current.birthtimeNs !== created.birthtimeNs
      )
        throw new Error('Build output was replaced.');
      await saveReceipt(store, {
        version: 1,
        project,
        directory,
        kind,
        proof,
        bytes,
        lastUsed: Date.now(),
        reproducible: true,
      });
      return result;
    });
  const settings = await storagePolicy(fs);
  return settings.revision || estimate !== undefined
    ? withArtifactLease(store, 'storage', run)
    : run();
}

export async function withArtifactRead<T>(
  root: string,
  directory: string,
  read: () => Promise<T>,
): Promise<T> {
  artifactKind(directory);
  const fs = await SrijikaProjectFileSystem.open(root);
  const store = await artifactStore(fs);
  if (!store) throw new Error('Missing artifact state.');
  return withArtifactLease(store, directory, async () => {
    if (await exists(store, 'cleanup.json'))
      throw new Error('Resolve pending artifact recovery first.');
    const row = await receipt(store, directory);
    if (!row) throw new Error('Missing artifact receipt.');
    async function verify() {
      await checkArtifactParents(fs, directory);
      const current = await artifactProof(fs, directory, await disclosurePolicy(root));
      if (
        row?.project !== (await projectIdentity(fs)) ||
        row.proof !== current.proof ||
        row.bytes !== current.bytes
      )
        throw new Error('Artifact identity changed.');
    }
    await verify();
    const result = await read();
    await verify();
    await saveReceipt(store, { ...row, lastUsed: Math.max(Date.now(), row.lastUsed + 1) });
    return result;
  });
}
