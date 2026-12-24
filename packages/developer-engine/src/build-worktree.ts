import { basename, dirname, join, resolve } from 'node:path';
import { SrijikaProjectFileSystem as FS } from './project-filesystem.js';

async function line(fs: FS, name: string) {
  if ((await fs.inspectRegularFile(name)).nlink !== 1) throw new Error('Linked worktree marker.');
  const text = (await fs.readText(name, 4096)).source.trimEnd();
  if (!text || /[\p{Cc}]/u.test(text)) throw new Error('Invalid worktree marker.');
  return text;
}

// Validate the link in both directions. Do not run Git or load hooks.
export async function common(fs: FS) {
  if (!(await fs.isRegularFile('.git').catch(() => false))) {
    await fs.inspectDirectory('.git');
    await fs.inspectRegularFile('.git/HEAD');
    return fs.resolve('.git');
  }
  const marker = await line(fs, '.git');
  if (!marker.startsWith('gitdir: ')) throw new Error('Invalid worktree root.');
  const child = await FS.open(resolve(fs.root, marker.slice(8)));
  const store = dirname(dirname(child.root));
  if (
    basename(dirname(child.root)) !== 'worktrees' ||
    basename(store) !== '.git' ||
    resolve(child.root, await line(child, 'commondir')) !== store ||
    resolve(child.root, await line(child, 'gitdir')) !== join(fs.root, '.git')
  )
    throw new Error('Unverified worktree location.');
  await child.inspectRegularFile('HEAD');
  await (await FS.open(store)).inspectRegularFile('HEAD');
  return store;
}

export async function authorizedWorktree(root: string, source: string) {
  const here = await FS.open(root);
  const other = await FS.open(source);
  if (here.root === other.root || (await common(here)) !== (await common(other)))
    throw new Error('Choose an explicitly trusted linked worktree of this repository.');
  return other;
}
