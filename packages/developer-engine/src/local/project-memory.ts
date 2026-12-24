import { randomUUID } from 'node:crypto';
import type { Stats } from 'node:fs';
import { mkdir, open, rename, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, relative, sep } from 'node:path';
import { disclosurePolicy, type DisclosurePolicy } from '../disclosure.js';
import { SrijikaProjectFileSystem, sameFileIdentity } from '../project-filesystem.js';
import type { TaskDecision } from '../backend/task-brief.js';
import { withWriter } from './usage-store.js';
import {
  applyEvent,
  decision,
  decodeHistory,
  emptyHistory,
  encodeHistory,
  gitHead,
  hash,
  sha,
  type History,
} from './decision-history.js';

const dir = '.srijika-memory-v1';
function ensurePrivate(s: Stats) {
  if (process.platform !== 'win32' && (s.uid !== process.getuid?.() || s.mode & 0o077))
    throw new Error('Use a private decision directory and file.');
  if (!s.isDirectory() && (!s.isFile() || s.nlink !== 1))
    throw new Error('Expected a private regular decision file.');
}

async function storage(root: string, create = false) {
  const base = process.env['XDG_STATE_HOME'] || homedir();
  if (!isAbsolute(base)) throw new Error('Use an absolute local state directory.');
  const project = await SrijikaProjectFileSystem.open(root);
  const fs = await SrijikaProjectFileSystem.open(base).catch((error: unknown) => {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    if (create)
      throw new Error(
        'Create the local state directory specified by XDG_STATE_HOME before saving decisions.',
        {
          cause: error,
        },
      );
  });
  if (!fs) return;
  const inside = relative(project.root, fs.resolve(dir));
  if (!isAbsolute(inside) && inside !== '..' && !inside.startsWith('..' + sep))
    throw new Error('Choose a local state directory outside this project.');
  const projectDir = dir + '/' + sha(project.root);
  for (const directory of [dir, projectDir]) {
    if (create) {
      try {
        await mkdir(fs.resolve(directory), { mode: 0o700 });
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
      }
    }
    try {
      ensurePrivate(await fs.inspectDirectory(directory));
    } catch (error) {
      if (!create && error instanceof Error && 'code' in error && error.code === 'ENOENT') return;
      throw error;
    }
  }
  return SrijikaProjectFileSystem.open(fs.resolve(projectDir));
}

const file = 'history-v2.dat';
type Store = {
  fs: SrijikaProjectFileSystem;
  history: History;
  packed: boolean;
  deleted: Set<string>;
  records: TaskDecision[];
  active: Set<string>;
  policy: DisclosurePolicy;
};

async function load(fs: SrijikaProjectFileSystem, policy: DisclosurePolicy): Promise<Store> {
  const read = async (name: string, limit: number) => {
    const before = await fs.inspectRegularFile(name);
    ensurePrivate(before);
    const { source } = await fs.readText(name, limit);
    const after = await fs.inspectRegularFile(name);
    ensurePrivate(after);
    if (!sameFileIdentity(before, after)) throw new Error('Decision history changed. Retry.');
    return source;
  };
  const { history, packed, deleted } = (await fs.isRegularFile(file))
    ? decodeHistory(await read(file, 6 * 1024 * 1024))
    : { history: emptyHistory(), packed: false, deleted: new Set<string>() };
  const records = [...history.records];
  const legacy = (await fs.readDirectory('.', { maximumEntries: 256 }))
    .map((e) => e.name)
    .filter((name) => /^[a-f0-9]{64}\.json$/.test(name))
    .sort();
  for (const name of legacy) {
    if (deleted.has(name.slice(0, 64))) continue;
    const body = await read(name, 12288);
    try {
      const value = JSON.parse(body) as TaskDecision;
      const row = decision(value);
      if (row.id !== value.id || row.id + '.json' !== name || records.some((r) => r.id === row.id))
        throw new Error();
      records.push(row);
    } catch {
      throw new Error('Mismatched project decision.');
    }
  }
  const active = new Set(records.map((row) => row.id));
  for (const event of history.events) {
    for (const old of event.archived) active.delete(old);
    if (event.type === 'rollback' && records.some((row) => row.id === event.id))
      active.add(event.id);
  }
  return { fs, history, records, packed, active, policy, deleted };
}

async function transaction<T>(root: string, create: boolean, fn: (store: Store) => Promise<T>) {
  const policy = await disclosurePolicy(root);
  const fs = await storage(root, create);
  if (!fs) return;
  return withWriter(
    fs.resolve('decisions'),
    async () => fn(await load(fs, policy)),
    'Decision storage',
  );
}

async function publish(store: Store) {
  const { fs, history, packed } = store;
  const body = encodeHistory(history, packed);
  const temp = fs.resolve(randomUUID() + '.tmp');
  const handle = await open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(body);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.inspectDirectory('.');
    if (await fs.isRegularFile(file)) ensurePrivate(await fs.inspectRegularFile(file));
    await rename(temp, fs.resolve(file));
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}

function allowed(policy: DisclosurePolicy, row: TaskDecision) {
  return (
    policy.allowsText(row.selector) &&
    policy.allowsText(row.note) &&
    (!row.source || policy.allowsPath(row.source.file)) &&
    (!row.test || policy.allowsPath(row.test)) &&
    (!row.gitRevision || policy.allowsText(row.gitRevision))
  );
}

function visible(store: Store, row: TaskDecision): TaskDecision {
  return allowed(store.policy, row)
    ? row
    : { id: row.id, selector: '[withheld]', note: '[withheld]', revision: row.revision };
}

function checkId(id: string) {
  if (!hash.test(id)) throw new Error('Use the full decision ID from memory list.');
}

function current(store: Store, id: string) {
  checkId(id);
  const row = store.records.find((r) => r.id === id);
  if (!row || !allowed(store.policy, row)) throw new Error('Unknown or withheld project decision.');
  return row;
}

export function freshness(
  row: TaskDecision,
  revision: string | undefined,
  head: string | undefined,
) {
  if (!revision) return null;
  if (row.revision !== revision) return true;
  if (!row.gitRevision) return false;
  return head ? row.gitRevision !== head : null;
}

// Do not create a writer lock for a read-only client. Reject an overlapping
// transaction, including a history replacement during a legacy-file scan.
export async function readDecisions(root: string, policy: DisclosurePolicy) {
  const fs = await storage(root);
  if (!fs) return [];
  const before = await fs.inspectDirectory('.');
  ensurePrivate(before);
  const store = await load(fs, policy);
  const head = await gitHead(root);
  const after = await fs.inspectDirectory('.');
  ensurePrivate(after);
  if (
    !sameFileIdentity(before, after) ||
    (await fs.readDirectory('.', { maximumEntries: 256 })).some((e) => e.name === 'decisions.lock')
  )
    throw new Error('Decision history changed. Retry.');
  return activeDecisions(store, head);
}

function activeDecisions(store: Store, head: string | undefined) {
  return store.records
    .filter((r) => store.active.has(r.id))
    .map((r) => {
      const row = visible(store, r);
      return row.gitRevision ? { ...row, stale: freshness(row, row.revision, head) } : row;
    });
}

export async function listDecisions(root: string) {
  return (
    (await transaction(root, false, async (store) => {
      return activeDecisions(store, await gitHead(root));
    })) ?? []
  );
}

export async function saveDecision(
  root: string,
  value: Omit<TaskDecision, 'id'>,
  supersedes?: string,
) {
  const row = decision(value);
  const id = await transaction(root, true, async (store) => {
    if (!allowed(store.policy, row))
      throw new Error(
        'Decision withheld. Avoid excluded paths, credentials and embedded instructions.',
      );
    if (store.deleted.has(row.id))
      throw new Error('This decision was forgotten. Save a distinct decision.');
    const present = store.records.some((r) => r.id === row.id);
    if (present && !supersedes && store.active.has(row.id)) return row.id;
    if (present) throw new Error('Decision already exists. Check memory history.');
    if (supersedes !== undefined) {
      if (current(store, supersedes).selector !== row.selector || !store.active.has(supersedes))
        throw new Error('Supersede an active decision on the same selector.');
    } else if (store.active.size >= 32)
      throw new Error('Forget or compact an older decision before adding more.');
    store.history.records.push(row);
    applyEvent(
      store.history,
      supersedes ? 'supersede' : 'save',
      row.id,
      supersedes ? [supersedes] : [],
    );
    await publish(store);
    return row.id;
  });
  if (!id) throw new Error('Decision storage unavailable.');
  return id;
}

export async function forgetDecision(root: string, id: string) {
  checkId(id);
  const done = await transaction(root, false, async (store) => {
    const { fs, history } = store;
    const legacy = id + '.json';
    if (!store.deleted.has(id)) {
      if (!store.records.some((r) => r.id === id)) throw new Error('Unknown project decision.');
      history.records = history.records.filter((r) => r.id !== id);
      applyEvent(history, 'forget', id);
      await publish(store);
    }
    // A committed tombstone also masks a legacy file if cleanup was interrupted.
    if (await fs.isRegularFile(legacy)) {
      ensurePrivate(await fs.inspectRegularFile(legacy));
      await unlink(fs.resolve(legacy));
    }
    return true;
  });
  if (!done) throw new Error('Unknown project decision.');
}

export async function decisionHistory(root: string, revision?: string) {
  return (
    (await transaction(root, false, async (store) => {
      const head = await gitHead(root);
      return {
        version: 2,
        records: store.records.map((row) => ({
          ...visible(store, row),
          active: store.active.has(row.id),
          stale: freshness(row, revision, head),
        })),
        events: store.history.events,
      };
    })) ?? emptyHistory()
  );
}

export async function reviewDecision(
  root: string,
  action: 'compact' | 'rollback' | 'export',
  id: string,
  revision: string | undefined,
  approval?: string,
) {
  checkId(id);
  const result = await transaction(root, false, async (store) => {
    const { active, history } = store;
    const row = current(store, id);
    if (action === 'rollback' ? active.has(id) : !active.has(id))
      throw new Error('Check active records in memory history.');
    const head = await gitHead(root);
    const stale = freshness(row, revision, head);
    const archived: string[] = [];
    if (action === 'compact') {
      for (const other of store.records)
        if (other.selector === row.selector && other.id !== id && active.has(other.id)) {
          current(store, other.id);
          archived.push(other.id);
        }
    }
    if (action === 'rollback') {
      let winner = id;
      for (const event of history.events) {
        if (event.archived.includes(winner) && event.type !== 'compact') winner = event.id;
      }
      if (winner !== id && active.has(winner) && current(store, winner).selector === row.selector)
        archived.push(winner);
      if (!archived.length && active.size >= 32)
        throw new Error('Compact or forget a decision before restoring this one.');
    }
    const payload = { version: 1, record: row };
    const bytes = Buffer.byteLength(JSON.stringify(payload));
    if (action === 'export' && (stale !== false || bytes > 8192))
      throw new Error(
        'Export requires a current decision under 8192 bytes. Review its evidence first.',
      );
    const review = sha(
      JSON.stringify([
        action,
        id,
        sha(store.fs.root),
        history,
        archived,
        revision,
        head,
        store.policy.revision,
      ]),
    );
    if (approval === undefined)
      return { action, id, review, stale, ...(action === 'export' ? { bytes } : { archived }) };
    if (approval !== review)
      throw new Error('Review changed. Repeat the preview before approving.');
    if (action === 'export') return payload;
    applyEvent(history, action, id, archived);
    if (action === 'compact') store.packed = true;
    await publish(store);
    return { action, id, archived, stale, applied: true };
  });
  if (!result) throw new Error('Unknown project decision.');
  return result;
}
