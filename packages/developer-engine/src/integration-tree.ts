import { common } from './build-worktree.js';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep, isAbsolute } from 'node:path';
import { SrijikaProjectFileSystem as FS } from './project-filesystem.js';
import { git, oid, verifyPrimary, commitTree, treeContents } from './goal-git.js';
import { storagePreflight } from './artifact-preflight.js';

export interface IntegrationInput {
  base: string;
  left: string;
  right: string;
  full?: boolean;
}
type Content = Awaited<ReturnType<typeof treeContents>>;

async function verifyBytes(fs: FS, files: Content['files']) {
  for (const [name, blob] of files) {
    if ((await fs.inspectRegularFile(name)).nlink !== 1)
      throw new Error('Linked integration input.');
    const { data } = await fs.readBytes(name, 8 * 1024 * 1024);
    const id = createHash(blob.length === 40 ? 'sha1' : 'sha256')
      .update('blob ' + data.length + '\0')
      .update(data)
      .digest('hex');
    if (id !== blob) throw new Error('Integration input changed. Discard this result.');
  }
}

export async function materialize(db: FS, name: string, id: string, files: Content['files']) {
  const path = db.resolve(name);
  await mkdir(path);
  const fs = await FS.open(path);
  await git(db, 'read-tree', '--reset', id);
  await git(db, 'checkout-index', '--all', '--prefix=' + fs.root.replaceAll('\\', '/') + '/');
  await verifyBytes(fs, files);
  return fs;
}

interface Combined {
  before: FS;
  after: FS;
  target: string;
  head: string;
  changed: string[];
}

export async function combine<T>(
  root: string,
  input: IntegrationInput,
  review: (values: Combined) => Promise<T>,
) {
  const fs = await FS.open(root);
  await verifyPrimary(fs);
  const { left, right, base } = input;
  const commits = [left, right, base];
  if (
    !commits.every(oid) ||
    new Set(commits).size !== 3 ||
    !commits.every((v) => v.length === base.length)
  )
    throw new Error('Select an exact base and two independent commits.');
  const head = (await git(fs, 'rev-parse', 'HEAD')).trim();
  const original = await commitTree(fs, base);
  for (const id of [left, right]) await commitTree(fs, id);
  if ((await git(fs, 'merge-base', '--all', left, right)).trim() !== base)
    throw new Error('The common base changed. Review the two revisions again.');
  return withTemporaryRepository(fs, base, original.bytes + 128 * 1024 * 1024, async (db) => {
    let target: string;
    try {
      target = (await git(db, 'merge-tree', '--write-tree', left, right)).trim();
    } catch (cause) {
      throw new Error(
        'Merge conflict or unavailable merge-tree. Resolve the revisions separately and request a fresh review.',
        { cause },
      );
    }
    if (!oid(target)) throw new Error('Unresolved merge. Keep both changes separate.');
    const merged = await treeContents(db, target);
    const changed = (
      await git(
        db,
        'diff-tree',
        '--no-commit-id',
        '-r',
        '--no-renames',
        '--name-only',
        '-z',
        base,
        target,
      )
    )
      .split('\0')
      .filter(Boolean)
      .sort();
    if (!changed.length) throw new Error('No combined changes to verify.');
    const before = await materialize(db, 'before', base, original.files);
    const after = await materialize(db, 'after', target, merged.files);
    const result = await review({ before, after, target, changed, head });
    await verifyBytes(after, merged.files);
    if ((await git(fs, 'rev-parse', 'HEAD')).trim() !== head)
      throw new Error('Checkout changed while reviewing the combined tree.');
    return result;
  });
}

export async function withTemporaryRepository<T>(
  fs: FS,
  base: string,
  estimate: number,
  review: (db: FS) => Promise<T>,
) {
  const temp = await realpath(tmpdir());
  const inside = relative(fs.root, temp);
  if (!isAbsolute(inside) && inside !== '..' && !inside.startsWith('..' + sep))
    throw new Error('Choose a private temporary directory outside the project.');
  const repository = await FS.open(await common(fs));
  const objects = repository.resolve('objects');
  await repository.inspectDirectory('objects');
  if (/[\r\n]/u.test(objects)) throw new Error('Unsafe repository location.');
  await storagePreflight(fs.root, estimate);
  const scratch = await mkdtemp(join(temp, 'srijika-review-'));
  const identity = await lstat(scratch);
  try {
    const db = await FS.open(scratch);
    await git(
      db,
      'init',
      '--quiet',
      '--template=',
      '--object-format=' + (base.length === 40 ? 'sha1' : 'sha256'),
    );
    await writeFile(
      db.resolve('.git/objects/info/alternates'),
      objects.replaceAll('\\', '/') + '\n',
      { flag: 'wx', mode: 0o600 },
    );
    return await review(db);
  } finally {
    await dispose();
  }
  async function dispose() {
    const now = await lstat(scratch);
    if (!now.isDirectory() || now.ino !== identity.ino || now.dev !== identity.dev)
      throw new Error('Temporary checkout replaced. Inspect the scratch area manually.');
    await rm(scratch, { recursive: true, force: true });
  }
}
