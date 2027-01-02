import { createHash } from 'node:crypto';
import type { Stats } from 'node:fs';
import { archiveLimit } from '../backend/modules/portable/archive/format.js';
import { projectIdentity } from '../artifact-store.js';
import {
  sameFileIdentity,
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  SrijikaProjectFileSystem as FS,
} from '../project-filesystem.js';
import { readBatches } from '../source-batches.js';

const ignoredDirectories = new Set([
  ...SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  '.cache',
  '.nuxt',
  '.output',
  '.pnpm-store',
  '.pytest_cache',
  '.srijika-guard-v1',
  '.svelte-kit',
  '.venv',
  '.vite',
  '__pycache__',
  'playwright-report',
  'release-bundles',
  'test-results',
]);
const privateDirectories = new Set(['.aws', '.gnupg', '.ssh']);
const ignoredSymlinkNames = new Set([...ignoredDirectories, ...privateDirectories]);
const privateFile =
  /^(?:\.git|\.git-credentials|\.npmrc|\.netrc|\.pypirc|id_(?:rsa|dsa|ecdsa|ed25519)|(?:credentials?|secrets?|passwords?|tokens?|private[-_]?keys?)\.(?:txt|json|ya?ml|ini))$|\.(?:key|pem|pfx|p12)$/iu;
const dotenv = /^\.env(?:$|\.(?!example$|sample$|template$)[\w.-]+$)/iu;
const ignoredDirectory = (name: string) =>
  ignoredDirectories.has(name.toLowerCase()) || privateDirectories.has(name.toLowerCase());
const generatedFile = /^(?:\.DS_Store|Thumbs\.db)$|\.(?:log|tsbuildinfo|pyc|srijika\.tmp)$/iu;
const maximumEntries = 32_768;
const maximumFileBytes = 16 * 1024 * 1024;
const maximumTotalBytes = 512 * 1024 * 1024;

export function guardRevisionExcludesPath(path: string, directory = false): boolean {
  const parts = path.split('/');
  const name = parts.pop()!;
  return (
    parts.some(ignoredDirectory) ||
    (directory
      ? ignoredDirectory(name)
      : privateFile.test(name) || dotenv.test(name) || generatedFile.test(name))
  );
}

async function inventory(fs: FS) {
  const directories = new Map<string, Stats>();
  const files: string[] = [];
  let entriesSeen = 0;

  async function visit(directory: string, depth: number) {
    if (depth > 48) throw new Error('Guard input is too deeply nested.');
    directories.set(directory, await fs.inspectDirectory(directory));
    const entries = await fs.readDirectory(directory, {
      ignoredSymlinkNames,
      maximumEntries: maximumEntries - entriesSeen,
    });
    entriesSeen += entries.length;
    const names = new Set<string>();
    for (const entry of entries) {
      if (guardRevisionExcludesPath(entry.name, entry.isDirectory() || entry.isSymbolicLink()))
        continue;
      const folded = entry.name.normalize('NFC').toLowerCase();
      if (
        /[\\:\p{Cc}\p{Cs}\uFFFD\u202a-\u202e\u2066-\u2069]|[. ]$/u.test(entry.name) ||
        names.has(folded)
      )
        throw new Error('Unsupported Guard input name.');
      names.add(folded);
      const path = directory === '.' ? entry.name : directory + '/' + entry.name;
      if (entry.isDirectory()) await visit(path, depth + 1);
      else if (entry.isFile()) files.push(path);
      else throw new Error('Unsupported Guard input type.');
    }
  }

  await visit('.', 0);
  return { directories, files: files.sort() };
}

async function snapshot(fs: FS): Promise<string> {
  const checkout = await projectIdentity(fs);
  const { directories, files } = await inventory(fs);
  const signature = createHash('sha256').update('srijika-guard-revision-v1\0' + checkout + '\0');
  const checked = new Map<string, Stats>();
  let bytes = 0;

  for await (const input of readBatches(files, async (path) => {
    const stat = await fs.inspectRegularFile(path);
    if (stat.nlink !== 1) throw new Error('Linked Guard input.');
    const { data, size } = await fs.readBytes(
      path,
      path.endsWith('.sjm') ? archiveLimit : maximumFileBytes,
    );
    return { path, stat, size, hash: createHash('sha256').update(data).digest('hex') };
  })) {
    bytes += input.size;
    if (bytes > maximumTotalBytes) throw new Error('Guard inputs are too large.');
    checked.set(input.path, input.stat);
    signature.update(JSON.stringify([input.path, input.stat.mode & 0o111, input.hash]) + '\0');
  }

  for await (const same of readBatches(files, async (path) =>
    sameFileIdentity(checked.get(path)!, await fs.inspectRegularFile(path)),
  )) {
    if (!same) throw new Error('Guard input changed.');
  }
  for await (const same of readBatches([...directories.keys()], async (path) =>
    sameFileIdentity(directories.get(path)!, await fs.inspectDirectory(path)),
  )) {
    if (!same) throw new Error('Guard input tree changed.');
  }
  if (checkout !== (await projectIdentity(fs))) throw new Error('Guard checkout changed.');
  return signature.digest('hex');
}

export async function guardRevision(root: string): Promise<string> {
  try {
    return await snapshot(await FS.open(root));
  } catch {
    throw new Error(
      'Could not determine the Guard revision. Check for linked, unsupported, oversized, or changing inputs.',
    );
  }
}
