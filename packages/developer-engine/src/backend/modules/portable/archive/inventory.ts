import { posix } from 'node:path';
import { SrijikaProjectFileSystem } from '../../../../project-filesystem.js';
import { discoverWorkspaceApps } from '../../../../workspace-discovery.js';
import { readReceipt } from './installed.js';

export const portableReceiptLimit = 8 * 1024 * 1024;

/** Read ownership records without opening module source or running the project. */
export async function inspectPortableModuleReceipts(root: string) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const registry = await discoverWorkspaceApps(fs.root);
  const apps = registry.apps.flatMap((app) =>
    app.members
      ? app.members.map((member) => ({
          id: app.id + '/' + member.id,
          root: app.root + '/' + member.root,
        }))
      : [{ id: app.root === '.' ? 'project' : app.id, root: app.root }],
  );
  const entries = [];
  let remaining = portableReceiptLimit;
  for (const app of apps) {
    const directory = posix.join(app.root, 'srijika.portable');
    const records = await fs.readDirectory(directory, { allowMissing: true, maximumEntries: 128 });
    for (const record of records.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = posix.join(directory, record.name);
      const receipt = await readReceipt(fs, directory, record.name, remaining);
      remaining -= receipt.bytes;
      if (app.root !== '.' && !receipt.data.feature.startsWith(app.root + '/'))
        throw new Error('Portable receipt belongs to another application.');
      entries.push({ app: app.id, path, ...receipt.data });
    }
  }
  return entries;
}
