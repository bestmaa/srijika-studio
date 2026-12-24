import { statfs } from 'node:fs/promises';
import { digest } from './backend/impact.js';
import { artifactKind, type FS } from './artifact-store.js';

const file = 'srijika.storage.json';
const invalid =
  'Invalid storage policy. Use version 1, nonnegative whole numbers and exact output directories.';
interface StoragePolicy {
  version: 1;
  maxBytes?: number;
  minAgeDays?: number;
  minFreeBytes?: number;
  buildBytes?: number;
  exclude?: string[];
}
export async function storagePolicy(fs: FS) {
  let settings: StoragePolicy = { version: 1 };
  let revision = '';
  if (await fs.isRegularFile(file)) {
    if ((await fs.inspectRegularFile(file)).nlink !== 1) throw new Error(invalid);
    const source = (await fs.readText(file, 16384)).source;
    try {
      settings = JSON.parse(source) as StoragePolicy;
      const numbers = ['maxBytes', 'minAgeDays', 'minFreeBytes', 'buildBytes'];
      if (
        settings.version !== 1 ||
        Object.entries(settings).some(
          ([k, v]) =>
            k !== 'version' &&
            k !== 'exclude' &&
            (!numbers.includes(k) || !Number.isSafeInteger(v) || v < 0),
        ) ||
        (settings.exclude !== undefined &&
          (!Array.isArray(settings.exclude) ||
            settings.exclude.length > 64 ||
            !settings.exclude.every((path) => artifactKind(path))))
      )
        throw new Error(invalid);
      revision = digest(source);
    } catch {
      throw new Error(invalid);
    }
  }
  return { ...settings, revision };
}
export async function availableBytes(root: string) {
  const { bavail, bsize } = await statfs(root, { bigint: true });
  if (bavail < 0n || bsize <= 0n) throw new Error('Cannot verify available storage.');
  return Number(bavail * bsize);
}
