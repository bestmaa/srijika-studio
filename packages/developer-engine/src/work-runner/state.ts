import { createHash, randomUUID } from 'node:crypto';
import { basename, dirname, resolve, relative, isAbsolute, sep } from 'node:path';
import { hostname, homedir } from 'node:os';
import { projectIdentity, prepareDirectory } from '../artifact-store.js';
import { digest } from '../backend/modules/files.js';
import { SrijikaProjectFileSystem as FS } from '../project-filesystem.js';
import { readJournal, recordCheckpoint } from '../work-journal.js';

export interface Handoff {
  version: 1;
  id: string;
  revision: string;
  evidence: string;
  checks: number;
  tests: number;
  durationMs: number;
}
export interface WorkCheckpoint {
  version: 1;
  key: string;
  graph: string;
  planId: string;
  generator: string;
  run: string;
  host: string;
  pid: number;
  revision: string;
  state: 'running' | 'stopping' | 'cancelled' | 'failed' | 'completed' | 'paused';
  completed: Handoff[];
  pending: string[];
  peak: number;
}
const machine = digest(hostname());

export async function checkout(directory: string) {
  const absolute = resolve(directory);
  const parent = await FS.open(dirname(absolute));
  const name = basename(absolute);
  if (!name || name === '.' || name === '..') throw new Error('Choose a project directory.');
  const root = parent.resolve(name);
  const key = digest(
    process.platform === 'win32' || process.platform === 'darwin' ? root.toLowerCase() : root,
  );
  // Keep the same private identity across atomic creation and later inspection.
  const home = process.env['XDG_STATE_HOME'] || homedir();
  if (!isAbsolute(home)) throw new Error('Choose an absolute private state directory.');
  const state = await FS.open(home);
  const folder = '.srijika-scopes-v1',
    scope = folder + '/' + key;
  for (const entry of [folder, '.srijika-policy-v1', '.srijika-runs-v1']) {
    const inside = relative(root, state.resolve(entry));
    if (!isAbsolute(inside) && inside !== '..' && !inside.startsWith('..' + sep))
      throw new Error('Keep task state outside the checkout.');
  }
  for (const path of [folder, scope]) {
    const stat = await prepareDirectory(state, path);
    if (
      process.platform !== 'win32' &&
      (stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)
    )
      throw new Error('Use private local task state.');
  }
  const anchor = await FS.open(state.resolve(scope));
  return { anchor, parent, key, root };
}
export type Checkout = Awaited<ReturnType<typeof checkout>>;

export async function revision({ root, parent }: Checkout) {
  try {
    await parent.inspectDirectory(basename(root));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return 'vacant';
    throw error;
  }
  const fs = await FS.open(root);
  const hash = createHash('sha256').update(await projectIdentity(fs));
  const files = await fs.walkFiles(['.'], {
    maximumFiles: 8192,
    ignoredDirectoryNames: new Set(['node_modules', '.git']),
    allowIgnoredDirectorySymlinks: true,
    acceptFile: (name) =>
      !/^\.env(?:\.(?:local|production|test|development|staging))*$/iu.test(name) &&
      !/\.(?:sqlite3?|db)(?:-wal|-shm)?$/iu.test(name),
  });
  let remaining = 96 * 1024 * 1024;
  for (const { relativePath } of files) {
    const { data } = await fs.readBytes(relativePath, Math.min(remaining, 16 * 1024 * 1024));
    remaining -= data.length;
    if (remaining < 0) throw new Error('Project exceeds the local work scan budget.');
    hash.update(JSON.stringify([relativePath, data.length])).update(data);
  }
  return hash.digest('hex');
}

export async function latest({ anchor, key }: Checkout) {
  const journal = await readJournal(anchor, 'runs');
  const entry = journal.changes
    .slice()
    .reverse()
    .find((v) => v !== null && typeof v === 'object' && 'key' in v && v.key === key) as
    WorkCheckpoint | undefined;
  if (
    entry &&
    (entry.version !== 1 ||
      !Array.isArray(entry.completed) ||
      !Array.isArray(entry.pending) ||
      !Number.isSafeInteger(entry.pid) ||
      entry.pid < 1)
  )
    throw new Error('Invalid local work checkpoint.');
  return { journal, entry };
}

export function active(row: WorkCheckpoint) {
  if (row.state !== 'running' && row.state !== 'stopping') return false;
  if (row.host !== machine) return true;
  try {
    process.kill(row.pid, 0);
    return true;
  } catch (e) {
    return !(e instanceof Error && 'code' in e && e.code === 'ESRCH');
  }
}

export async function acquire(
  project: Checkout,
  graph: string,
  generator: string,
  planId: string,
  start: string,
  prior?: WorkCheckpoint,
) {
  const { journal, entry } = await latest(project);
  if (entry && active(entry)) throw new Error('The project already has an active writer.');
  if ((entry?.run ?? null) !== (prior?.run ?? null))
    throw new Error('Work changed during preview. Read current status.');
  const same =
    entry?.planId === planId &&
    entry.graph === graph &&
    entry.generator === generator &&
    entry.revision === start;
  const next: WorkCheckpoint = {
    version: 1,
    graph,
    key: project.key,
    planId,
    generator,
    run: randomUUID(),
    host: machine,
    pid: process.pid,
    revision: start,
    state: 'running',
    completed: same ? entry.completed : [],
    pending: [],
    peak: same ? entry.peak : 0,
  };
  await recordCheckpoint(project.anchor, journal, [next], 'runs');
  return next;
}

async function update(project: Checkout, change: (current: WorkCheckpoint) => WorkCheckpoint) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { journal, entry } = await latest(project);
    if (!entry) throw new Error('Missing work checkpoint.');
    const next = change(entry);
    try {
      await recordCheckpoint(project.anchor, journal, [next], 'runs');
      return next;
    } catch (error) {
      if (!(
        error instanceof Error &&
        error.cause instanceof Error &&
        'code' in error.cause &&
        error.cause.code === 'EEXIST'
      ))
        throw error;
    }
  }
  throw new Error('Work is busy. Check status before retrying.');
}
export async function save(project: Checkout, row: WorkCheckpoint) {
  await update(project, (entry) => {
    if (entry.run !== row.run) throw new Error('Task ownership changed.');
    if (entry.state === 'stopping') row.state = 'cancelled';
    return row;
  });
}
export async function productWorkStatus(directory: string) {
  const project = await checkout(directory);
  const { entry } = await latest(project);
  if (!entry) return { state: 'idle' as const };
  const current = await revision(project);
  return { ...entry, active: active(entry), stale: entry.revision !== current };
}
export async function cancelProductWork(directory: string, planId: string) {
  const project = await checkout(directory);
  const first = (await latest(project)).entry;
  return update(project, (entry) => {
    if (
      entry.run !== first?.run ||
      entry.planId !== planId ||
      !['running', 'stopping'].includes(entry.state)
    )
      throw new Error('Choose the active plan to cancel.');
    entry.state = active(entry) ? 'stopping' : 'cancelled';
    return entry;
  });
}
