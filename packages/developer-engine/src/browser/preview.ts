import { posix } from 'node:path';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';

export const browserFileLimit = 2500;
const entryLimit = 20000;

// Reserve space in the physical walk for new directories and files, including
// empty directories that remain after undo. Root entries have a separate cap.
export async function previewLimits(
  fs: SrijikaProjectFileSystem,
  rootEntries: number,
  preview?: ReadonlyMap<string, string | null>,
) {
  let maximumDirectories = browserFileLimit;
  let maximumEntries = entryLimit;
  const directories = new Set<string>();
  if (preview && preview.size > browserFileLimit * 2)
    throw new Error('Browser preview exceeds the change limit.');
  for (const [path, source] of preview ?? []) {
    const parts = path.split('/');
    if (
      parts.length > 33 ||
      parts.some((part) => !part || part === '.' || part === '..' || part.includes('\\'))
    )
      throw new Error('Use a project-relative browser preview path within 32 directories.');
    const exists = await fs.isRegularFile(path);
    const delta = Number(source !== null) - Number(exists);
    if (parts.length === 1) rootEntries += delta;
    else maximumEntries -= delta;
    if (source === null || exists) continue;
    for (
      let dir = posix.dirname(path);
      dir !== '.' && !directories.has(dir);
      dir = posix.dirname(dir)
    ) {
      directories.add(dir);
      try {
        await fs.inspectDirectory(dir);
        break;
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      }
      maximumDirectories--;
      if (dir.includes('/')) maximumEntries--;
      else rootEntries++;
    }
  }
  if (rootEntries > browserFileLimit || maximumDirectories < 1 || maximumEntries < browserFileLimit)
    throw new Error('Browser preview exceeds the project directory or entry limit.');
  return { maximumEntries: Math.min(entryLimit, maximumEntries), maximumDirectories };
}
