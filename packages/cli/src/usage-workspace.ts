import { SrijikaProjectFileSystem, discoverWorkspaceApps } from '@srijika/developer-engine';
import { readUsage, type Sample } from './usage-store.js';

export async function workspaceUsage(root: string, selected: string | undefined) {
  const fs = await SrijikaProjectFileSystem.open(root);
  if (!(await fs.isRegularFile('srijika.workspace.json')))
    throw new Error('Workspace usage requires a version 3 registry.');
  const registry = await discoverWorkspaceApps(fs.root);
  if (registry.source !== 'mixed')
    throw new Error('Workspace usage requires a version 3 registry.');
  const scopes = new Map([['@root', fs.root]]);
  for (const app of registry.apps) {
    scopes.set(app.id, fs.resolve(app.root));
    for (const child of app.members ?? []) {
      scopes.set(app.id + '/' + child.id, fs.resolve(app.root + '/' + child.root));
    }
  }
  if (selected && !scopes.has(selected)) throw new Error('Unknown workspace usage app.');
  const rows: (Sample & { app: string })[] = [];
  let opened = 0;
  for (const [app, directory] of scopes) {
    if (selected && app !== selected) continue;
    if (++opened > 512) throw new Error('Too many usage roots. Choose --app <id>.');
    const records = await readUsage(directory);
    if (rows.length + records.length > 50000)
      throw new Error('Too many records. Choose --app <id>.');
    for (const row of records) rows.push({ ...row, app });
  }
  return rows;
}
