import { posix } from 'node:path';
import type { SrijikaProjectFileSystem } from './project-filesystem.js';

export const manifest = 'srijika.workspace.json';
export const workspaceMarkers = [
  ['workspace', manifest],
  ['browser', 'srijika.browser.json'],
  ['react', 'srijika.config.json'],
  ['api', 'srijika.database.json'],
  ['api', 'srijika.backend.json'],
  ['api', 'srijika.bindings.json'],
  ['api', 'srijika.rust.json'],
  ['api', 'srijika.go.json'],
  ['api', 'srijika.python.json'],
] as const;

export type MarkerKind = (typeof workspaceMarkers)[number][0];

export function checkPath(path: string) {
  if (path.length > 512 || /[\p{Cc}\\:]/u.test(path))
    throw new Error('Workspace discovery requires portable project-relative paths.');
}

export function markerKind(files: Set<string>): MarkerKind | undefined {
  const kinds = new Set(
    workspaceMarkers.filter(([, file]) => files.has(file)).map(([kind]) => kind),
  );
  // Service workspaces also save the backend selection alongside the manifest.
  if (kinds.has('workspace')) kinds.delete('api');
  if (kinds.size > 1)
    throw new Error('Ambiguous project markers. Select a project root with one application kind.');
  return [...kinds][0];
}

export async function workspaceMarkerKind(fs: SrijikaProjectFileSystem, path = '') {
  const files = new Set<string>();
  for (const [, file] of workspaceMarkers)
    if (await fs.isRegularFile(posix.join(path, file))) files.add(file);
  return markerKind(files);
}
