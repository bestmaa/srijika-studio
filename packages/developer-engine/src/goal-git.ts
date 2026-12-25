import { SrijikaProjectFileSystem } from './project-filesystem.js';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { common } from './build-worktree.js';
import { exists, type FS } from './artifact-store.js';

// Git for Windows accepts /dev/null here but rejects the Windows device namespace.
const gitNull = '/dev/null';
export const oid = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
export async function git(fs: FS, ...args: string[]) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)),
  );
  Object.assign(env, {
    GIT_CONFIG_GLOBAL: gitNull,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_NO_LAZY_FETCH: '1',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_ALLOW_PROTOCOL: '',
  });
  try {
    const result = await promisify(execFile)(
      'git',
      [
        '-c',
        'core.hooksPath=' + gitNull,
        '-c',
        'core.fsmonitor=false',
        '-c',
        'core.longpaths=true',
        '-c',
        'gc.auto=0',
        '-c',
        'maintenance.auto=false',
        '-c',
        'submodule.recurse=false',
        '-c',
        'core.autocrlf=false',
        '-c',
        'core.untrackedCache=false',
        ...args,
      ],
      { cwd: fs.root, env, maxBuffer: 2 * 1024 * 1024, timeout: 60000, encoding: 'utf8' },
    );
    return result.stdout;
  } catch {
    throw new Error(
      'Git could not complete this worktree operation. Check the local repository and worktree status.',
    );
  }
}

export async function verifyPrimary(fs: FS) {
  if ((await common(fs)) !== fs.resolve('.git'))
    throw new Error('Choose a primary checkout with a local Git directory.');
  if (await exists(fs, '.git/worktrees')) await fs.inspectDirectory('.git/worktrees');
  await verifyGitSettings(fs);
}

export async function verifyGitSettings(fs: FS) {
  const repository = await SrijikaProjectFileSystem.open(await common(fs));
  if ((await repository.inspectRegularFile('config')).nlink !== 1)
    throw new Error('Use an unlinked local repository configuration.');
  const config = await git(fs, 'config', '--name-only', '--list');
  if (
    config
      .split('\n')
      .some((key) =>
        /^(?:filter\.|extensions\.(?:worktreeconfig|partialclone)$|core\.(?:sparsecheckout|worktree)$|remote\..+\.promisor$)/i.test(
          key,
        ),
      )
  )
    throw new Error('Use a complete checkout without custom filters or sparse settings.');
  if ((await git(fs, 'rev-parse', '--show-prefix')).trim())
    throw new Error('Choose the repository root.');
}

export async function commitTree(fs: FS, commit: string) {
  if (
    !oid(commit) ||
    (await git(fs, 'rev-parse', '--verify', commit + '^{commit}')).trim() !== commit
  )
    throw new Error('Supply the full local base commit ID.');
  return treeContents(fs, commit);
}

export async function treeContents(fs: FS, commit: string) {
  if (!oid(commit)) throw new Error('Expected a full tree identifier.');
  const tree = await git(fs, 'ls-tree', '-r', '-l', '-z', commit);
  const files = new Map<string, string>();
  const folded = new Set<string>();
  const directories = new Set<string>();
  let bytes = 0;
  for (const item of tree.split('\0')) {
    if (!item) continue;
    const match = /^100(?:644|755) blob ([0-9a-f]+)\s+(\d+)\t(.+)$/.exec(item);
    if (!match) throw new Error('Use regular tracked files without symlinks or submodules.');
    const path = match[3]!;
    const components = path.split('/');
    const name = path.normalize('NFC').toLowerCase();
    if (
      /[\\:\p{Cc}\uFFFD]/u.test(path) ||
      components.length > 24 ||
      components.some((p) => !p || p === '.' || p === '..' || p.toLowerCase() === '.git') ||
      folded.has(name) ||
      Number(match[2]) > 8 * 1024 * 1024 ||
      (bytes += Number(match[2])) > 128 * 1024 * 1024 ||
      files.size >= 8192
    )
      throw new Error('Unsupported path or size in worktree input.');
    files.set(path, match[1]!);
    folded.add(name);
    for (let i = 1; i < components.length; i++) directories.add(components.slice(0, i).join('/'));
  }
  return { files, directories, bytes };
}

export async function dirty(fs: FS) {
  return !!(await git(
    fs,
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=all',
    '--ignored=matching',
    '--ignore-submodules=none',
  ));
}

// Recheck bytes independently of index flags, ignore patterns and timestamp caches.
export async function cleanCheckout(fs: FS, commit: string) {
  if (
    (await git(fs, 'rev-parse', 'HEAD')).trim() !== commit ||
    (await git(fs, 'rev-parse', '--abbrev-ref', 'HEAD')).trim() !== 'HEAD' ||
    (await dirty(fs))
  )
    return false;
  const { files, directories } = await commitTree(fs, commit);
  let count = 0;
  for (const dir of ['', ...directories]) {
    for (const entry of await fs.readDirectory(dir, { maximumEntries: 16384 })) {
      const file = dir ? dir + '/' + entry.name : entry.name;
      if (file === '.git') continue;
      if (entry.isDirectory() && directories.has(file)) continue;
      if (!entry.isFile() || !files.has(file) || (await fs.inspectRegularFile(file)).nlink !== 1)
        return false;
      const { data } = await fs.readBytes(file, 8 * 1024 * 1024);
      const oid = createHash(commit.length === 40 ? 'sha1' : 'sha256')
        .update('blob ' + data.length + '\0')
        .update(data)
        .digest('hex');
      if (files.get(file) !== oid) return false;
      count++;
    }
  }
  return count === files.size;
}
