import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, relative, sep } from 'node:path';
import { git, oid, treeContents, verifyGitSettings } from './goal-git.js';
import { materialize, withTemporaryRepository } from './integration-tree.js';
import { SrijikaProjectFileSystem as FS } from './project-filesystem.js';

export interface ChangeOptions {
  commit?: string;
  workingTree?: boolean;
  base?: string;
  untracked?: boolean;
}

export class MissingParent extends Error {
  constructor(
    readonly commit: string,
    readonly base: string,
  ) {
    super('The parent is unavailable locally. Review the complete history.');
  }
}

export interface FileChange {
  input: 'committed' | 'staged' | 'unstaged' | 'untracked';
  status: string;
  file: string;
  previous?: string;
}

export function validateComparison(options: ChangeOptions) {
  if (!!options.commit === !!options.workingTree || (options.untracked && !options.workingTree))
    throw new Error('Choose --commit <rev> or --working-tree with optional --untracked.');
  for (const rev of [options.commit, options.base])
    if (
      rev !== undefined &&
      (rev.length > 256 || !/^[\w][\w./^~-]*$/u.test(rev) || rev.includes('..'))
    )
      throw new Error('Use a local commit ID, branch, tag or ancestor reference.');
}

async function revision(fs: FS, ref: string) {
  const id = (await git(fs, 'rev-parse', '--verify', '--end-of-options', ref + '^{commit}')).trim();
  if (!oid(id)) throw new Error('Unknown local revision.');
  return id;
}

function names(raw: string) {
  return raw.split('\0').filter(Boolean);
}

async function diff(fs: FS, input: FileChange['input'], ...args: string[]) {
  const fields = names(
    await git(
      fs,
      'diff',
      '--no-ext-diff',
      '--no-textconv',
      '--ignore-submodules=all',
      '--relative',
      '--name-status',
      '--find-renames',
      '-z',
      ...args,
      '--',
      '.',
    ),
  );
  const changes: FileChange[] = [];
  for (let i = 0; i < fields.length;) {
    const status = fields[i++]!;
    const previous = status.startsWith('R') ? fields[i++] : undefined;
    const file = fields[i++];
    if (!file || !/^(?:[AMD]|R\d+)$/u.test(status)) throw new Error('Unsupported Git change.');
    changes.push({ input, status, file, ...(previous && { previous }) });
  }
  return changes;
}

// Keep the original relative path beneath every enclosing workspace policy.
// A detached subtree alone would lose the prefix used by disclosurePolicy.
async function snapshotLocation(db: FS, commit: string, prefix: string, side: string) {
  const parts = prefix ? prefix.split('/') : [];
  if (parts.length > 24 || /[\\:\p{Cc}\uFFFD]/u.test(prefix))
    throw new Error('Unsafe snapshot location.');
  let target = side;
  let tree: string | undefined = commit;
  for (const part of parts) {
    if (!part || /[. ]$/u.test(part) || part.toLowerCase() === '.git')
      throw new Error('Unsafe snapshot directory.');
    await mkdir(db.resolve(target));
    if (tree) {
      const entries = names(await git(db, 'ls-tree', '-l', '-z', tree));
      const find = (name: string) => {
        // Reject ambiguous spellings even on case-sensitive hosts.
        const matches = entries.filter((row) => {
          const file = row.slice(row.indexOf('\t') + 1).replace(/[. ]+$/u, '');
          return file.normalize('NFC').toLowerCase() === name.normalize('NFC').toLowerCase();
        });
        if (matches.length > 1 || (matches[0] && !matches[0].endsWith('\t' + name)))
          throw new Error('Ambiguous snapshot entry.');
        return matches[0];
      };
      const marker = 'srijika.workspace.json',
        policy = 'srijika.disclosure.json';
      const workspace = find(marker),
        rules = find(policy);
      if (workspace && rules) {
        for (const [name, row, limit] of [
          [marker, workspace, 256 * 1024],
          [policy, rules, 16384],
        ] as const) {
          const blob = /^100(?:644|755) blob ([0-9a-f]+)\s+(\d+)\t/u.exec(row);
          if (!blob || !oid(blob[1]) || Number(blob[2]) > limit)
            throw new Error('Unsupported ancestor policy input.');
          const text = await git(db, 'cat-file', 'blob', blob[1]);
          if (text.includes('\uFFFD') || Buffer.byteLength(text) !== Number(blob[2]))
            throw new Error('Invalid ancestor policy encoding.');
          await writeFile(db.resolve(target + '/' + name), text, { flag: 'wx', mode: 0o600 });
        }
      }
      const entry = find(part);
      tree = entry && /^040000 tree ([0-9a-f]+)\s+-\t/u.exec(entry)?.[1];
      if (entry && !oid(tree)) throw new Error('Invalid subproject directory.');
    }
    target += '/' + part;
  }
  return { target, tree };
}

async function committedTree(db: FS, commit: string, prefix: string, side: string) {
  const { target, tree } = await snapshotLocation(db, commit, prefix, side);
  // A selected subproject may first appear after the repository's initial commit.
  if (!tree) {
    await mkdir(db.resolve(target));
    return FS.open(db.resolve(target));
  }
  const { files } = await treeContents(db, tree);
  return materialize(db, target, tree, files);
}

// Copy just the requested index paths and optional untracked inputs. A live graph could
// otherwise include ignored local edits, or tests absent from the requested revision.
async function workingTree(fs: FS, untracked: string[], destination?: FS) {
  const index = names(await git(fs, 'ls-files', '-v', '-z', '--cached', '--', '.'));
  if (index.some((line) => !line.startsWith('H '))) throw new Error('Incomplete Git index.');
  const files = [...index.map((line) => line.slice(2)), ...untracked].sort();
  if (files.length > 8192) throw new Error('Too many working tree inputs.');
  const hash = createHash('sha256');
  let total = 0;
  for (const file of files) {
    if (
      /[\\:\p{Cc}\uFFFD]/u.test(file) ||
      file.split('/').length > 24 ||
      file.split('/').some((s) => !s || s === '.' || s === '..' || s.toLowerCase() === '.git')
    )
      throw new Error('Unsafe working tree path.');
    if (!(await fs.isRegularFile(file))) continue;
    if ((await fs.inspectRegularFile(file)).nlink !== 1)
      throw new Error('Linked working tree input.');
    const { data, size } = await fs.readBytes(file, 8 * 1024 * 1024);
    if ((total += size) > 128 * 1024 * 1024) throw new Error('Working tree exceeds 128 MiB.');
    hash.update(file + '\0' + size + '\0').update(data);
    if (destination) {
      const path = destination.resolve(file);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, data, { flag: 'wx', mode: 0o600 });
    }
  }
  return hash.digest('hex');
}

interface Comparison {
  before?: FS;
  head?: FS;
  after: FS;
  base: string | null;
  commit: string;
  shallow: boolean;
  changes: FileChange[];
  workingRevision?: string;
}

export async function readChanges<T>(
  root: string,
  options: ChangeOptions,
  review: (input: Comparison) => Promise<T>,
) {
  const fs = await FS.open(root);
  const repository = await FS.open((await git(fs, 'rev-parse', '--show-toplevel')).trimEnd());
  const prefix = relative(repository.root, fs.root).split(sep).join('/');
  if (prefix && repository.resolve(prefix) !== fs.root) throw new Error('Invalid project root.');
  await verifyGitSettings(repository);
  const commit = await revision(fs, options.commit ?? 'HEAD');
  const shallow = (await git(fs, 'rev-parse', '--is-shallow-repository')).trim() === 'true';
  // A shallow boundary can hide a real parent from rev-list. Inspect the commit header.
  const base = options.base
    ? await revision(fs, options.base)
    : options.workingTree
      ? commit
      : (/^parent ([0-9a-f]+)$/mu.exec(
          (await git(fs, 'cat-file', 'commit', commit)).split('\n\n', 1)[0]!,
        )?.[1] ?? null);
  if (base && !oid(base)) throw new Error('Invalid parent revision.');
  if (base && shallow && !(await revision(fs, base).catch(() => undefined)))
    throw new MissingParent(commit, base);
  const changes: FileChange[] = base
    ? base === commit
      ? []
      : await diff(fs, 'committed', base, commit)
    : names(await git(fs, 'ls-tree', '-r', '--name-only', '-z', commit, '--', '.')).map((file) => ({
        file,
        status: 'A',
        input: 'committed',
      }));
  async function localChanges() {
    const untracked = options.untracked
      ? names(await git(fs, 'ls-files', '--others', '--exclude-standard', '-z', '--', '.'))
      : [];
    return {
      untracked,
      entries: [
        ...(await diff(fs, 'staged', '--cached', commit)),
        ...(await diff(fs, 'unstaged')),
        ...untracked.map((file) => ({ file, input: 'untracked' as const, status: '?' })),
      ],
    };
  }
  const separateHead = options.workingTree && base !== commit;
  const estimate = (separateHead ? 3 : 2) * 128 * 1024 * 1024;
  return withTemporaryRepository(repository, commit, estimate, async (db) => {
    const before = base ? await committedTree(db, base, prefix, 'before') : undefined;
    if (!options.workingTree)
      return review({
        base,
        commit,
        shallow,
        changes,
        ...(before && { before }),
        after: await committedTree(db, commit, prefix, 'after'),
      });
    const local = await localChanges();
    const { target, tree } = await snapshotLocation(db, commit, prefix, 'after');
    // The committed range ends at HEAD. Live edits can remove or relax its root and child rules.
    let head: FS | undefined;
    if (separateHead && tree) {
      const { files } = await treeContents(db, tree);
      if ([...files.keys()].some((file) => /(?:^|\/)srijika\.disclosure\.json$/iu.test(file)))
        head = await materialize(db, 'head', tree, files);
    }
    await mkdir(db.resolve(target));
    const after = await FS.open(db.resolve(target));
    const workingRevision = await workingTree(fs, local.untracked, after);
    const result = await review({
      base,
      commit,
      shallow,
      changes: [...changes, ...local.entries],
      ...(before && { before }),
      ...(head && { head }),
      after,
      workingRevision,
    });
    if (
      commit !== (await revision(fs, 'HEAD')) ||
      JSON.stringify(local) !== JSON.stringify(await localChanges()) ||
      workingRevision !== (await workingTree(fs, local.untracked))
    )
      throw new Error('Working tree changed during comparison.');
    return result;
  });
}
