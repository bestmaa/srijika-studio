import { randomUUID } from 'node:crypto';
import { mkdir, rm, rmdir } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { SrijikaProjectFileSystem } from '../../project-filesystem.js';
import { digest, readCurrent, type PlannedFile } from './files.js';
import {
  createRecoveryFile,
  recoveryArtifact,
  recoveryDir,
  recoveryHash,
  recoveryPath,
  replaceRecoveryFile,
} from './recovery-files.js';
import { readReceipt } from './portable/archive/installed.js';
import { moduleMigrationHistory } from './recovery-history.js';

const home = '.srijika/module-recovery';
const active = home + '/active.json';
const limit = 20 * 1024 * 1024;
const idPattern = /^[a-f0-9]{32}$/u;
const hash = Type.String({ pattern: '^[a-f0-9]{64}$' });
const ownerSchema = Type.Object(
  { id: Type.String({ pattern: idPattern.source }), pid: Type.Integer({ minimum: 1 }) },
  { additionalProperties: false },
);
const snapshotSchema = Type.Object(
  {
    version: Type.Literal(1),
    root: hash,
    id: Type.String({ pattern: idPattern.source }),
    api: Type.Optional(Type.String({ maxLength: 512 })),
    portableLock: Type.Optional(Type.String({ maxLength: 512 })),
    portableCatalog: Type.Optional(hash),
    schemaChanged: Type.Boolean(),
    history: Type.Object(
      {
        kind: Type.Union([
          Type.Literal('none'),
          Type.Literal('sqlite'),
          Type.Literal('history-only'),
        ]),
        revision: Type.String({ pattern: '^(?:[a-f0-9]{64})?$' }),
      },
      { additionalProperties: false },
    ),
    files: Type.Array(
      Type.Object(
        {
          path: Type.String({ minLength: 1, maxLength: 512 }),
          before: Type.Union([Type.Null(), Type.String({ maxLength: 1024 * 1024 })]),
          after: hash,
          mode: Type.Integer({ minimum: 0, maximum: 0o777 }),
        },
        { additionalProperties: false },
      ),
      { minItems: 1, maxItems: 1024 },
    ),
  },
  { additionalProperties: false },
);
type Snapshot = Static<typeof snapshotSchema>;
type Owner = Static<typeof ownerSchema>;
const id = () => randomUUID().replaceAll('-', '');
const folder = (id: string) => home + '/' + id;
const marker = (id: string, name: 'complete' | 'restored' | 'restoring') => folder(id) + '/' + name;

async function owner(fs: SrijikaProjectFileSystem) {
  const text = await readCurrent(fs, active);
  if (text === undefined) return;
  if ((await fs.inspectRegularFile(active)).nlink !== 1)
    throw new Error('Recovery owner must not be linked.');
  const data: unknown = JSON.parse(text);
  if (!Value.Check(ownerSchema, data)) throw new Error('The module recovery owner is invalid.');
  return data;
}

function alive(owner: Owner) {
  try {
    process.kill(owner.pid, 0);
    return true;
  } catch (error) {
    return !(error instanceof Error && 'code' in error && error.code === 'ESRCH');
  }
}

async function lock(fs: SrijikaProjectFileSystem, recoveryId: string) {
  await createRecoveryFile(fs, active, JSON.stringify({ id: recoveryId, pid: process.pid }), id());
}

async function unlock(fs: SrijikaProjectFileSystem, recoveryId: string) {
  if ((await owner(fs))?.id !== recoveryId) throw new Error('The module recovery owner changed.');
  await rm(fs.resolve(active));
}

function validScope(path: string) {
  return (
    path === '.' ||
    path.split('/').every((piece) => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$/u.test(piece))
  );
}

function validate(snapshot: Snapshot, fs: SrijikaProjectFileSystem, recoveryId: string) {
  if (
    snapshot.id !== recoveryId ||
    snapshot.root !== digest(fs.root) ||
    (snapshot.api && !validScope(snapshot.api)) ||
    (snapshot.portableLock &&
      (!validScope(snapshot.portableLock) ||
        !/(?:^|\/)srijika\.portable\.lock$/u.test(snapshot.portableLock))) ||
    new Set(snapshot.files.map(({ path }) => path.toLowerCase())).size !== snapshot.files.length ||
    snapshot.files.some(
      ({ path, before }) =>
        !recoveryPath(path) || (before !== null && Buffer.byteLength(before) > 1024 * 1024),
    )
  )
    throw new Error('Invalid module recovery snapshot or project.');
}

async function readSnapshot(fs: SrijikaProjectFileSystem, recoveryId: string) {
  if (!idPattern.test(recoveryId)) throw new Error('Choose a module recovery ID.');
  const path = folder(recoveryId) + '/snapshot.json';
  if ((await fs.inspectRegularFile(path)).nlink !== 1)
    throw new Error('The recovery snapshot must not be linked.');
  const data: unknown = JSON.parse((await fs.readText(path, limit)).source);
  if (!Value.Check(snapshotSchema, data)) throw new Error('Invalid module recovery snapshot.');
  validate(data, fs, recoveryId);
  return data;
}

// Other receipts can pin this release. Keep the journal valid across interrupted
// writes of the upgraded receipt, while refusing changes to the rest of the catalog.
async function portableCatalog(
  fs: SrijikaProjectFileSystem,
  lock: string,
  files: readonly { path: string }[],
) {
  const directory = lock.slice(0, -'.lock'.length);
  const records = files.filter(({ path }) => path.startsWith(directory + '/'));
  if (records.length !== 1) throw new Error('Expected a single upgraded portable receipt.');
  const record = records[0]!.path.slice(directory.length + 1);
  const entries = await fs.readDirectory(directory, { maximumEntries: 132 });
  let budget = 32 * 1024 * 1024;
  const siblings = [];
  for (const { name } of entries) {
    if (name === record || name.startsWith(record + '.srijika-')) continue;
    const receipt = await readReceipt(fs, directory, name, budget);
    budget -= receipt.bytes;
    siblings.push(digest(JSON.stringify(receipt.data)));
  }
  return digest(JSON.stringify(siblings.sort()));
}

/** Journal exact, reviewed source bytes before a write can affect the project. */
export async function writeModuleUpgrade(
  fs: SrijikaProjectFileSystem,
  changes: readonly PlannedFile[],
  options: { api?: string; portableLock?: string },
) {
  const recoveryId = id();
  await recoveryDir(fs, home);
  try {
    await lock(fs, recoveryId);
  } catch (cause) {
    throw new Error(
      'Another module operation holds the recovery journal. Inspect module recover.',
      { cause },
    );
  }
  try {
    const api = options.api && (relative(fs.root, options.api).split(sep).join('/') || '.');
    const files = [];
    for (const file of changes) {
      if (file.status === 'unchanged') continue;
      if (file.status === 'conflict' || !recoveryPath(file.path))
        throw new Error('Resolve unsafe module upgrade path: ' + file.path);
      const source = await readCurrent(fs, file.path);
      const bytes = source === undefined ? null : digest(source);
      if (bytes !== file.current) throw new Error('File changed before the upgrade: ' + file.path);
      const previous = source === undefined ? null : await fs.inspectRegularFile(file.path);
      if (previous && previous.nlink !== 1) throw new Error('Managed source must not be linked.');
      files.push({
        path: file.path,
        before: source ?? null,
        after: digest(file.source),
        mode: previous ? previous.mode & 0o777 : 0o644,
      });
    }
    const snapshot = {
      version: 1 as const,
      root: digest(fs.root),
      id: recoveryId,
      ...(api && { api }),
      ...(options.portableLock && {
        portableLock: options.portableLock,
        portableCatalog: await portableCatalog(fs, options.portableLock, files),
      }),
      schemaChanged: files.some(({ path }) => /\.resource\.(?:ts|go|rs|py)$/u.test(path)),
      history: await moduleMigrationHistory(options.api),
      files,
    };
    if (!Value.Check(snapshotSchema, snapshot))
      throw new Error('Module upgrade exceeds the recovery limit.');
    validate(snapshot, fs, recoveryId);
    const source = JSON.stringify(snapshot);
    if (Buffer.byteLength(source) > limit)
      throw new Error('Module upgrade exceeds the recovery limit.');
    await recoveryDir(fs, folder(recoveryId));
    await createRecoveryFile(fs, folder(recoveryId) + '/snapshot.json', source, id());
    try {
      const originals = new Map(files.map((file) => [file.path, file]));
      for (const change of changes) {
        const saved = originals.get(change.path);
        if (!saved) continue;
        await replaceRecoveryFile(
          fs,
          change.path,
          change.current,
          change.source,
          saved.mode,
          recoveryId,
        );
      }
      await createRecoveryFile(fs, marker(recoveryId, 'complete'), 'complete\n', id());
      return recoveryId;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Write failed.';
      throw new Error('Module upgrade interrupted. Recovery ID ' + recoveryId + '. ' + message, {
        cause: error,
      });
    }
  } finally {
    await unlock(fs, recoveryId);
  }
}

const undoId = (id: string) => digest('restore/' + id).slice(0, 32);

async function review(root: string, recoveryId: string) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const saved = await readSnapshot(fs, recoveryId);
  const completed = await fs.isRegularFile(marker(recoveryId, 'complete'));
  const restored = await fs.isRegularFile(marker(recoveryId, 'restored'));
  const blockers: string[] = [];
  const history = await moduleMigrationHistory(saved.api ? fs.resolve(saved.api) : undefined);
  if (history.kind !== saved.history.kind || history.revision !== saved.history.revision)
    blockers.push('Migration history changed. Prepare a separate database recovery plan.');
  if (saved.schemaChanged && history.kind === 'history-only')
    blockers.push(
      'Applied schema compatibility is unverified. Prepare a separate database recovery plan.',
    );
  if (
    saved.portableLock &&
    saved.portableCatalog !== (await portableCatalog(fs, saved.portableLock, saved.files))
  )
    blockers.push('Portable module receipts changed. Review dependency pins before recovery.');
  const currentOwner = await owner(fs);

  const files = [];
  for (const item of saved.files) {
    const current = await recoveryHash(fs, item.path);
    const previous = item.before === null ? null : digest(item.before);
    const [backup, rollbackBackup] = await Promise.all(
      [recoveryId, undoId(recoveryId)].map((id) =>
        recoveryHash(fs, recoveryArtifact(item.path, id, 'bak')),
      ),
    );
    const interrupted =
      current === null &&
      ((!completed && backup === previous && backup !== null) ||
        (rollbackBackup === item.after && rollbackBackup !== null));
    if (current !== null && (await fs.inspectRegularFile(item.path)).nlink !== 1) {
      const stages = [recoveryId, undoId(recoveryId)].map((id) =>
        recoveryArtifact(item.path, id, 'new'),
      );
      const stat = await fs.inspectRegularFile(item.path);
      const linked = await Promise.all(
        stages.map(async (path) => {
          if (!(await fs.isRegularFile(path))) return false;
          const staged = await fs.inspectRegularFile(path);
          return stat.nlink === 2 && staged.ino === stat.ino && staged.dev === stat.dev;
        }),
      );
      if (!linked.some(Boolean)) blockers.push('Review linked source in ' + item.path);
    }
    if (current !== previous && current !== item.after && !interrupted)
      blockers.push('Review independent edits in ' + item.path);
    files.push({
      path: item.path,
      current,
      previous,
      status: current === previous ? 'unchanged' : item.before === null ? 'remove' : 'restore',
    });
  }
  const plan = {
    recoveryId,
    completed,
    restored,
    blockers,
    files: files.map(({ path, status }) => ({ path, status })),
    database: history.kind,
  };
  const planId =
    !restored && !blockers.length && digest(JSON.stringify([fs.root, history, saved, files, plan]));
  return { fs, saved, files, currentOwner, plan: { ...plan, ...(planId && { planId }) } };
}

export async function planModuleRecovery(root: string, recoveryId: string) {
  const result = await review(root, recoveryId);
  if (result.currentOwner && (result.currentOwner.id !== recoveryId || alive(result.currentOwner)))
    return {
      ...result.plan,
      planId: undefined,
      blockers: [...result.plan.blockers, 'A module operation is active.'],
    };
  return result.plan;
}

export async function listModuleRecoveries(root: string) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const entries = await fs.readDirectory(home, { allowMissing: true, maximumEntries: 256 });
  return Promise.all(
    entries
      .filter((entry) => entry.isDirectory() && idPattern.test(entry.name))
      .map(async ({ name: recoveryId }) => ({
        recoveryId,
        completed: await fs.isRegularFile(marker(recoveryId, 'complete')),
        restored: await fs.isRegularFile(marker(recoveryId, 'restored')),
      })),
  );
}

async function clearArtifacts(fs: SrijikaProjectFileSystem, saved: Snapshot) {
  for (const { path, before, after } of saved.files) {
    const previous = before === null ? null : digest(before);
    for (const [id, expected] of [
      [saved.id, previous],
      [undoId(saved.id), after],
    ] as const) {
      for (const [kind, hash] of [
        ['bak', expected],
        ['new', id === saved.id ? after : previous],
      ] as const) {
        const file = recoveryArtifact(path, id, kind);
        if (hash && (await recoveryHash(fs, file)) === hash) await rm(fs.resolve(file));
      }
    }
  }
}

export async function applyModuleRecovery(root: string, recoveryId: string, planId: string) {
  const first = await review(root, recoveryId);
  if (
    !planId ||
    first.plan.planId !== planId ||
    (first.currentOwner && (first.currentOwner.id !== recoveryId || alive(first.currentOwner)))
  )
    throw new Error('Stale, active or blocked module recovery. Review again.');
  const { fs, saved } = first;
  const restoring = marker(recoveryId, 'restoring');
  await createRecoveryFile(fs, restoring, String(process.pid), id());
  let acquired = false;
  let portable = false;
  try {
    if (!first.currentOwner) {
      await lock(fs, recoveryId);
      acquired = true;
    }
    if (saved.portableLock) {
      try {
        await mkdir(fs.resolve(saved.portableLock), { mode: 0o700 });
      } catch (error) {
        if (
          !first.currentOwner ||
          !(error instanceof Error && 'code' in error && error.code === 'EEXIST')
        )
          throw error;
        if ((await fs.readDirectory(saved.portableLock, { maximumEntries: 1 })).length)
          throw new Error('The portable module lock requires inspection.', { cause: error });
      }
      portable = true;
    }
    const current = await review(root, recoveryId);
    if (current.plan.planId !== planId) throw new Error('The project changed during recovery.');
    const savedByPath = new Map(saved.files.map((file) => [file.path, file]));
    for (const row of current.files.reverse()) {
      if (row.status === 'unchanged') continue;
      const file = savedByPath.get(row.path)!;
      await replaceRecoveryFile(
        fs,
        row.path,
        row.current,
        file.before,
        file.mode,
        undoId(recoveryId),
        true,
      );
    }
    await clearArtifacts(fs, saved);
    await createRecoveryFile(fs, marker(recoveryId, 'restored'), 'restored\n', id());
    await unlock(fs, recoveryId);
    acquired = false;
    return { ...current.plan, restored: true };
  } finally {
    if (portable) await rmdir(fs.resolve(saved.portableLock!));
    if (acquired) await unlock(fs, recoveryId);
    await rm(fs.resolve(restoring));
  }
}
