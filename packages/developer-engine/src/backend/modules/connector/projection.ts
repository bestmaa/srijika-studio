import { posix } from 'node:path';
import type { SrijikaProjectFileSystem } from '../../../project-filesystem.js';
import type { ModuleChange } from '../files.js';

const maximumFiles = 4096;
const maximumEntries = maximumFiles * 8;
const maximumDepth = 32;
export const sourceByteLimit = 32 * 1024 * 1024;
export const sourceFileLimit = 1024 * 1024;
export const sourceFile = (name: string) =>
  /\.(?:[mc]?[jt]sx?|go|rs|py|sql|css|toml)$|^(?:srijika\..+\.json|package\.json|go\.mod)$/i.test(
    name,
  );

export interface SourceProjection {
  files: readonly ModuleChange[];
  locks: readonly string[];
}

// The inventory walks every directory and entry, even for files excluded from
// the revision hash. Removing files leaves their parent directories in place.
export async function sourceLimits(fs: SrijikaProjectFileSystem, projection?: SourceProjection) {
  let lockEntries = 0,
    addedEntries = 0,
    addedDirectories = 0;
  const visited = new Set<string>();
  async function reserve(directory: string) {
    for (let path = directory; path !== '.' && !visited.has(path); path = posix.dirname(path)) {
      visited.add(path);
      try {
        await fs.inspectDirectory(path);
        break;
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      }
      if (++addedDirectories >= maximumFiles)
        throw new Error('Projected inventory exceeds the 4096-directory limit.');
      addedEntries++;
    }
  }
  if (projection) {
    // The same preview runs before and under the per-application locks.
    for (const path of projection.locks) await reserve(path);
    lockEntries = addedEntries;
    for (const file of projection.files) {
      if (file.status === 'remove') addedEntries--;
      if (file.status !== 'create') continue;
      if (file.path.split('/').length > maximumDepth)
        throw new Error('Projected inventory exceeds the 32-directory depth limit.');
      addedEntries++;
      await reserve(posix.dirname(file.path));
    }
  }
  return {
    maximumFiles,
    maximumDepth,
    maximumEntries: maximumEntries - Math.max(lockEntries, addedEntries),
    maximumDirectories: maximumFiles - addedDirectories,
  };
}

export function checkProjectedSources(sizes: Map<string, number>, projection: SourceProjection) {
  for (const file of projection.files) {
    if (!sourceFile(posix.basename(file.path))) continue;
    if (file.status === 'remove') sizes.delete(file.path);
    else {
      const size = Buffer.byteLength(file.source);
      if (size > sourceFileLimit) throw new Error('A projected inventory file exceeds 1 MiB.');
      sizes.set(file.path, size);
    }
  }
  if (sizes.size > maximumFiles) throw new Error('Projected inventory exceeds 4096 source files.');
  let remaining = sourceByteLimit;
  for (const size of sizes.values()) remaining -= size;
  if (remaining < 0) throw new Error('Projected inventory exceeds 32 MiB of source.');
}
