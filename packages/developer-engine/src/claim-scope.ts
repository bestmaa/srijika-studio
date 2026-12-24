import { homedir } from 'node:os';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { common } from './build-worktree.js';
import { exists, projectIdentity } from './artifact-store.js';
import { disclosurePolicy } from './disclosure.js';
import { SrijikaProjectFileSystem as FS } from './project-filesystem.js';
import { symbolItems } from './workspace-symbol-index.js';
import { symbolProgram } from './workspace-symbol-program.js';
import { workspaceEvidencePolicy } from './workspace-disclosure.js';

export interface Scope {
  path: string;
  generated: boolean;
  symbol?: string;
  targets: { file: string; member?: string }[];
}

const fold = (path: string) => path.normalize('NFC').toLowerCase();
const unsupported = 'Choose a safe project-relative path without links.';
export function safeClaimPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 1024 &&
    !/[\\:\p{Cc}]/u.test(value) &&
    value
      .split('/')
      .every((p) => !!p && p !== '.' && p !== '..' && !/^[.]git$/i.test(p) && !/[ .]$/.test(p))
  );
}

export async function claimProject(root: string) {
  const fs = await FS.open(root);
  let folder = fs;
  let parent = fs;
  let ledger = fs;
  for (;;) {
    if (await exists(folder, '.git')) {
      ledger = await FS.open(dirname(await common(folder)));
      parent = folder;
      break;
    }
    if (await exists(folder, 'srijika.workspace.json')) ledger = parent = folder;
    if (dirname(folder.root) === folder.root) break;
    folder = await FS.open(dirname(folder.root));
  }
  const state = relative(
    parent.root,
    resolve(process.env['XDG_STATE_HOME'] || homedir(), '.srijika-claims-v1'),
  );
  if (!isAbsolute(state) && state !== '..' && !state.startsWith('..' + sep))
    throw new Error('Keep claims outside the checkout.');
  const prefix = relative(parent.root, fs.root).split(sep).join('/');
  const policy = await disclosurePolicy(fs.root);
  return {
    fs,
    ledger,
    checkout: await projectIdentity(fs),
    policy,
    prefix: prefix ? prefix + '/' : '',
  };
}
export type ClaimProject = Awaited<ReturnType<typeof claimProject>>;

export function claimName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*){0,2}$/.test(value) &&
    value.length <= 128
  );
}

async function checkPath(project: ClaimProject, path: string, symbol?: string) {
  if (
    !safeClaimPath(path) ||
    !safeClaimPath(project.prefix + path) ||
    !project.policy.allowsPath(path)
  )
    throw new Error(unsupported);
  const parts = path.split('/');
  let parent = '';
  for (const [i, name] of parts.entries()) {
    const part = parent + name;
    if (!(await exists(project.fs, part))) break;
    if (i === parts.length - 1 && (await project.fs.isRegularFile(part).catch(() => false))) {
      if ((await project.fs.inspectRegularFile(part)).nlink !== 1) throw new Error(unsupported);
    } else {
      await project.fs.inspectDirectory(part);
      if (await exists(project.fs, part + '/.git')) throw new Error(unsupported);
      if (await exists(project.fs, part + '/srijika.disclosure.json')) {
        const child = await disclosurePolicy(project.fs.resolve(part));
        if (
          !child.allowsText(parts.slice(i + 1).join('/')) ||
          (symbol && !child.allowsText(symbol))
        )
          throw new Error(unsupported);
      }
    }
    parent = part + '/';
  }
  return fold(project.prefix + path);
}

export async function visibleScope(project: ClaimProject, scope: Scope) {
  try {
    await checkPath(project, scope.path, scope.symbol);
    return !scope.symbol || project.policy.allowsText(scope.symbol);
  } catch {
    return false;
  }
}

export async function claimScope(
  project: ClaimProject,
  input: string,
  generated: boolean,
  symbol?: string,
): Promise<Scope> {
  const path = input
    .replaceAll('\\', '/')
    .replace(/^(?:\.\/)+/, '')
    .replaceAll(/\/(?:\.\/|\/)+/g, '/')
    .replace(/\/$/, '');
  const file = await checkPath(project, path, symbol);
  if (symbol === undefined) return { path, generated, targets: [{ file }] };
  if (generated || !claimName(symbol) || !project.policy.allowsText(symbol))
    throw new Error('Choose a source symbol or a generated output.');
  const snapshot = await symbolProgram(project.fs.root);
  const matches = [...snapshot.files.values()].filter(
    (item) => fold(item.node.location.file) === fold(path),
  );
  if (matches.length !== 1) throw new Error('Choose one indexed source file for this symbol.');
  const policy = await workspaceEvidencePolicy(project.fs.root, snapshot.graph);
  const items = symbolItems(snapshot, matches[0]!.node.id + '#' + symbol).filter(
    (item) => item.role === 'definition' || item.role === 'reexport',
  );
  if (
    !items.some((item) => item.role === 'definition') ||
    items.length > 16 ||
    snapshot.warnings.has('unresolved-declaration') ||
    items.some(
      (item) =>
        item.certainty !== 'resolved' || !item.selector || !policy.allowsText(item.selector),
    )
  )
    throw new Error('Unresolved symbol. Claim the entire file.');
  const targets = [];
  for (const item of items) {
    const member = item.selector?.split('#')[1];
    if (!claimName(member)) throw new Error('Claim the entire file.');
    targets.push({ file: await checkPath(project, item.location.file), member });
  }
  return { path, generated, symbol, targets };
}

function memberOverlap(a: string, b: string) {
  return a === b || a.startsWith(b + '.') || b.startsWith(a + '.');
}

export function overlap(left: Scope, right: Scope) {
  for (const a of left.targets)
    for (const b of right.targets) {
      if (a.file === b.file) {
        if (!a.member || !b.member) return left.generated || right.generated ? 'output' : 'path';
        if (memberOverlap(a.member, b.member)) return 'symbol';
      }
      if (a.file.startsWith(b.file + '/') || b.file.startsWith(a.file + '/'))
        return left.generated || right.generated ? 'output' : 'subtree';
    }
}
