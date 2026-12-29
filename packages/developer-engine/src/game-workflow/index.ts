import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { digest, readCurrent, writePlan, type ModuleChange } from '../backend/modules/files.js';
import { inspectBrowser, manifest, profile } from '../browser/check.js';
import {
  readGameManifest,
  validateGameManifest,
  solveGameManifest,
  type GameLevel,
} from '../game-rules/index.js';
import { firstRegistry, ownedSources, registry, registryFile } from './files.js';

const receipt = 'srijika.levels.last.json';
const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
type Edit = { path: string; before: string | null; after: string | null };

function edits(before: string, extra: GameLevel[], layoutOnly: boolean, starter: boolean) {
  const game = readGameManifest(before);
  const previous = game.levels.at(-1)!;
  if (!extra.length || game.levels.length + extra.length > 256)
    throw new Error('Choose a nonempty batch within the 256 level limit.');
  previous.next = extra[0]!.id;
  const prior = registryIfNeeded(game.levels, layoutOnly, starter);
  const actions: Edit[] = [];
  for (const item of extra) {
    const level = { ...item };
    if (!layoutOnly) {
      const { asset, behavior, files } = ownedSources(level.id);
      level.assets = [asset];
      level.behavior = behavior;
      for (const [path, after] of files) actions.push({ path, before: null, after });
    }
    game.levels.push(level);
  }
  const next = validateGameManifest(game);
  const after = json(next);
  if (Buffer.byteLength(after) > 262144) throw new Error('Level manifest exceeds 256 KiB.');
  if (!layoutOnly)
    for (const [path, source] of registry(next.levels)) {
      if (prior.get(path) !== source)
        actions.push({ path, before: prior.get(path) ?? null, after: source });
    }
  actions.push({ path: manifest, before, after });
  return { actions, next, previous: previous.id };
}

function registryIfNeeded(levels: GameLevel[], layoutOnly: boolean, starter: boolean) {
  if (layoutOnly) return new Map<string, string>();
  if (!starter) return registry(levels);
  const paths = levels.filter((l) => l.behavior).map((l) => l.behavior);
  if (paths.length !== 1 || paths[0] !== 'src/features/trail/slots/harbor/behavior.js')
    throw new Error('Check the behavior registry or choose --layout-only.');
  return new Map([[registryFile, firstRegistry]]);
}

function recovery(text: string, current: string) {
  const stale = () =>
    new Error(
      'Recovery record changed or stale. Keep local edits and review the level files. ' +
        'To retain manual changes, back up the project, move srijika.levels.last.json outside it and preview again. This retires the previous undo.',
    );
  let row: unknown;
  try {
    row = JSON.parse(text);
  } catch {
    throw stale();
  }
  if (
    !row ||
    typeof row !== 'object' ||
    !('version' in row) ||
    row.version !== 1 ||
    !('before' in row) ||
    typeof row.before !== 'string' ||
    !row.before.trimStart().startsWith('{') ||
    !('after' in row) ||
    row.after !== digest(current) ||
    !('layoutOnly' in row) ||
    typeof row.layoutOnly !== 'boolean' ||
    !('starter' in row) ||
    typeof row.starter !== 'boolean' ||
    text !==
      json({
        version: 1,
        before: row.before,
        after: row.after,
        layoutOnly: row.layoutOnly,
        starter: row.starter,
      })
  )
    throw stale();
  const previous = readGameManifest(row.before);
  const batch = readGameManifest(current).levels.slice(previous.levels.length);
  const replay = edits(row.before, batch, row.layoutOnly, row.starter);
  if (json(replay.next) !== current) throw new Error('The previous batch is no longer reversible.');
  return {
    actions: replay.actions
      .reverse()
      .map(({ path, before, after }) => ({ path, before: after, after: before })),
    previous: replay.previous,
    next: previous,
    batch,
  };
}

async function changes(fs: SrijikaProjectFileSystem, actions: Edit[]) {
  const files: ModuleChange[] = [];
  for (const { path, before, after } of actions) {
    const source = await readCurrent(fs, path);
    if (
      (source ?? null) !== before ||
      (source !== undefined && (await fs.inspectRegularFile(path)).nlink !== 1)
    )
      throw new Error('Keep the existing file and resolve this conflict: ' + path);
    if (after === null) files.push({ path, status: 'remove', current: digest(before!) });
    else
      files.push({
        path,
        status: before === null ? 'create' : 'update',
        current: before === null ? null : digest(before),
        source: after,
        edited: false,
      });
  }
  return files;
}

export async function reviewLevelBatch(
  root: string,
  request: { levels: GameLevel[]; layoutOnly: boolean } | { undo: true },
  approval?: string,
) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const config = await profile(fs);
  if (config.gridVersion !== 2)
    throw new Error(
      'Reviewed batches require grid-v2. Use add level without generation options for a legacy project.',
    );
  const source = (await fs.readText(manifest, 262144)).source;
  const record = await readCurrent(fs, receipt);
  const undo = 'undo' in request;
  if (undo && !record) throw new Error('No previous level batch to undo.');
  const saved = record ? recovery(record, source) : undefined;
  const layoutOnly = undo ? false : request.layoutOnly;
  const starter = !undo && !layoutOnly && (await readCurrent(fs, registryFile)) === firstRegistry;
  const { actions, next, previous } = undo
    ? saved!
    : edits(source, request.levels, layoutOnly, starter);
  const batch = undo ? saved!.batch : request.levels;
  const beforeReport = await inspectBrowser(fs, config);
  if (!undo && beforeReport.diagnostics.length)
    throw new Error(
      'Fix the project before adding levels: ' + beforeReport.diagnostics[0]!.message,
    );
  actions.push({
    path: receipt,
    before: record ?? null,
    after: undo
      ? null
      : json({ version: 1, before: source, after: digest(json(next)), layoutOnly, starter }),
  });
  const preview = new Map(actions.map((item) => [item.path, item.after]));
  const check = await inspectBrowser(fs, config, { preview });
  if (check.diagnostics.length)
    throw new Error('Level preview failed: ' + check.diagnostics[0]!.message);
  const solution = solveGameManifest(next, { algorithm: 'astar' });
  if (!solution.ok)
    throw new Error('Could not verify progression. Review the level rules and search budget.');
  const files = await changes(fs, actions);
  const planId = digest(JSON.stringify([fs.root, beforeReport.revision, check.revision, files]));
  const ids = new Set([previous, ...batch.map((l) => l.id)]);
  const tests = [
    ...new Set(
      [...beforeReport.edges, ...check.edges]
        .filter((e) => e.kind === 'test' && e.to.startsWith('level:') && ids.has(e.to.slice(6)))
        .map((e) => e.from),
    ),
  ].sort();
  if (approval !== undefined) {
    if (approval !== planId) throw new Error('Level plan is stale. Preview the batch again.');
    await writePlan(fs, files);
  }
  return {
    version: 1,
    planId,
    operation: undo ? 'undo' : 'append',
    applied: approval !== undefined,
    previous,
    next: undo ? null : batch[0]?.id,
    owner: layoutOnly ? null : 'trail',
    tests,
    levels: batch.map(({ id, next, width, height }) => ({ id, next, width, height })),
    files: files.map(({ path, status }) => ({ path, status })),
    verified: solution.ok,
  };
}
