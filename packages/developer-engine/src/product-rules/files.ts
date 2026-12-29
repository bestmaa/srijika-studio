import {
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  type SrijikaProjectFileSystem,
} from '../project-filesystem.js';
import { checkPath, workspaceMarkers } from '../workspace-markers.js';
import { policyFile } from './policy.js';
import type { ProductRules } from './profiles.js';

const markers = new Set<string>([policyFile, ...workspaceMarkers.map(([, file]) => file)]);
const ignored = SRIJIKA_IGNORED_PROJECT_DIRECTORIES;
const script = /\.(?:[cm]?[jt]s|[jt]sx)$/iu;
const native = /\.(?:go|rs|py)$/iu;

export async function productFiles(fs: SrijikaProjectFileSystem, policy: ProductRules) {
  const files: string[] = [];
  let remaining = 32768;
  async function visit(dir: string) {
    if (dir.split('/').length > 32) throw new Error('Product scan exceeds 32 directory levels.');
    const entries = await fs.readDirectory(dir, {
      allowMissing: true,
      maximumEntries: remaining,
      entryLimitLabel: 32768,
      ignoredSymlinkNames: ignored,
    });
    remaining -= entries.length;
    if (entries.some((item) => markers.has(item.name))) return;
    for (const entry of entries) {
      if (ignored.has(entry.name)) continue;
      const path = dir + '/' + entry.name;
      checkPath(path);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile() && (script.test(path) || native.test(path))) {
        if (files.length >= 4096) throw new Error('Product scan exceeds 4096 source files.');
        files.push(path);
      }
    }
  }
  const roots = [policy.ownersRoot, policy.sharedRoot];
  if (policy.tests) roots.push(policy.tests.root);
  for (const root of roots) {
    // A configured path can itself cross a nested project boundary.
    const parts = root.split('/');
    for (let depth = 1; depth < parts.length; depth++)
      for (const marker of markers)
        if (await fs.isRegularFile(parts.slice(0, depth).join('/') + '/' + marker))
          throw new Error(policyFile + ' · Select a directory within this project.');
    await visit(root);
  }
  return files.sort();
}

export async function readProductSource(fs: SrijikaProjectFileSystem, path: string) {
  if ((await fs.inspectRegularFile(path)).nlink !== 1)
    throw new Error('Product source must not have hard links.');
  const { source, size } = await fs.readText(path, 512 * 1024);
  return { path, source, size, unsupported: native.test(path) };
}
