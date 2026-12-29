import { setTimeout as sleep } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { link, open, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, relative, sep } from 'node:path';
import { projectIdentity, prepareDirectory, missing } from './artifact-store.js';
import { SrijikaProjectFileSystem as FS } from './project-filesystem.js';
import { digest } from './backend/impact.js';

type JournalNamespace = 'goals' | 'claims' | 'handoffs' | 'github' | 'policy' | 'runs';
const pattern = /^([0-9]{8})\.json$/u;
const maxSize = 128 * 1024;

function checkPrivate(s: { uid: number; mode: number }) {
  if (process.platform !== 'win32' && (s.uid !== process.getuid?.() || (s.mode & 0o077) !== 0))
    throw new Error('Use private local task state.');
}

async function directory(fs: FS, create: boolean, namespace: JournalNamespace) {
  const folder =
    namespace === 'claims'
      ? '.srijika-claims-v1'
      : namespace === 'handoffs'
        ? '.srijika-handoffs-v1'
        : namespace === 'github'
          ? '.srijika-github-v1'
          : namespace === 'policy'
            ? '.srijika-policy-v1'
            : namespace === 'runs'
              ? '.srijika-runs-v1'
              : '.srijika-work-v1';
  const root = process.env['XDG_STATE_HOME'] || homedir();
  if (!isAbsolute(root)) throw new Error('Choose an absolute private state directory.');
  const parent = await FS.open(root);
  const scope = folder + '/' + (await projectIdentity(fs));
  const inside = relative(fs.root, parent.resolve(folder));
  if (!isAbsolute(inside) && inside !== '..' && !inside.startsWith('..' + sep))
    throw new Error('Keep task state outside the checkout.');
  try {
    for (const path of [folder, scope])
      checkPrivate(await (create ? prepareDirectory(parent, path) : parent.inspectDirectory(path)));
    return await FS.open(parent.resolve(scope));
  } catch (error) {
    if (!create && missing(error)) return;
    throw error;
  }
}

function parts(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid checkpoint.');
  return value as Record<string, unknown>;
}

// Sequence numbers act as compare-and-swap slots. A crashed writer can only leave a private temporary file.
export async function readJournal(fs: FS, namespace: JournalNamespace = 'goals') {
  for (let attempt = 0; ; attempt++) {
    try {
      return await readOnce(fs, namespace);
    } catch (error) {
      if (
        (namespace !== 'runs' && namespace !== 'policy') ||
        attempt >= 12 ||
        !(error instanceof Error) ||
        !/changed while Srijika was (?:scanning|reading|opening)/.test(error.message)
      )
        throw error;
      await sleep(Math.min(100, (attempt + 1) * 8));
    }
  }
}
async function readOnce(fs: FS, namespace: JournalNamespace) {
  const dir = await directory(fs, false, namespace);
  const changes: unknown[] = [];
  let sequence = 0,
    checksum = '',
    bytes = 0;
  if (dir) {
    const entries = (await dir.readDirectory('.', { maximumEntries: 4096 }))
      .map((e) => e.name)
      .filter((name) => pattern.test(name))
      .sort();
    for (const name of entries) {
      if (Number(name.slice(0, 8)) !== ++sequence) throw new Error('Missing task checkpoint.');
      const stat = await dir.inspectRegularFile(name);
      checkPrivate(stat);
      if (stat.nlink > 2 || (bytes += stat.size) > 16 * 1024 * 1024)
        throw new Error('Task history requires local review.');
      const { source } = await dir.readText(name, maxSize);
      let row;
      try {
        row = parts(JSON.parse(source));
      } catch (cause) {
        throw new Error('Malformed task checkpoint.', { cause });
      }
      if (
        row['version'] !== 1 ||
        row['previous'] !== checksum ||
        row['sequence'] !== sequence ||
        !Array.isArray(row['changes']) ||
        row['checksum'] !== digest(JSON.stringify([sequence, checksum, row['changes']]))
      )
        throw new Error('Invalid task history. Restore the last known complete local backup.');
      checksum = String(row['checksum']);
      changes.push(...(row['changes'] as unknown[]));
    }
  }
  return { changes, sequence, checksum, bytes };
}

export async function recordCheckpoint(
  fs: FS,
  base: Awaited<ReturnType<typeof readJournal>>,
  changes: unknown[],
  namespace: JournalNamespace = 'goals',
) {
  const sequence = base.sequence + 1;
  const previous = base.checksum;
  const checksum = digest(JSON.stringify([sequence, previous, changes]));
  const body = JSON.stringify({ version: 1, previous, sequence, changes, checksum });
  if (
    sequence > 4000 ||
    Buffer.byteLength(body) > maxSize ||
    base.bytes + Buffer.byteLength(body) > 16 * 1024 * 1024
  )
    throw new Error('Checkpoint exceeds the local journal limit.');
  const store = await directory(fs, true, namespace);
  if (!store) throw new Error('Missing local journal.');
  const temp = store.resolve(randomUUID() + '.tmp');
  const file = store.resolve(String(sequence).padStart(8, '0') + '.json');
  const output = await open(temp, 'wx', 0o600);
  try {
    try {
      await output.writeFile(body);
      await output.sync();
    } finally {
      await output.close();
    }
    await store.inspectRegularFile(temp);
    try {
      await link(temp, file);
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST')
        throw new Error('Task checkpoint changed. Read current status before retrying.', {
          cause: error,
        });
      throw error;
    }
  } finally {
    await unlink(temp).catch(() => undefined);
  }
}
