import { createHash, randomUUID } from 'node:crypto';
import { link, open, rename, rm } from 'node:fs/promises';
import { posix } from 'node:path';
import {
  mixedId,
  mixedPackageMarkers,
  parseMixedWorkspace,
  validateMixedWorkspace,
  type MixedApp,
  type MixedWorkspace,
} from './mixed-workspace.js';
import {
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  SrijikaProjectFileSystem,
} from './project-filesystem.js';
import { checkPath, manifest, markerKind, workspaceMarkers } from './workspace-markers.js';
import { workspaceMembers } from './workspace-members.js';

const fileLimit = 256 * 1024;
const metadataFiles = [...workspaceMarkers.map(([, file]) => file), ...mixedPackageMarkers];
const stale = 'Workspace changed. Preview workspace sync again before applying.';

function version(source: string) {
  try {
    return (JSON.parse(source) as { version?: unknown } | null)?.version;
  } catch {
    throw new Error('Invalid JSON in ' + manifest + '.');
  }
}

type Candidate = Pick<MixedApp, 'root' | 'kind'>;

async function scan(fs: SrijikaProjectFileSystem, move?: string) {
  const hash = createHash('sha256').update(JSON.stringify([fs.root, move]));
  let bytes = 0;
  async function read(path: string) {
    const { source, size } = await fs.readText(path, fileLimit);
    bytes += size;
    if (bytes > 16 * 1024 * 1024) throw new Error('Workspace metadata exceeds 16 MiB.');
    hash.update(JSON.stringify([path, source]));
    return source;
  }
  async function optional(path: string) {
    if (await fs.isRegularFile(path)) return read(path);
  }
  const saved = await optional(manifest);
  if (saved !== undefined && version(saved) !== 3)
    throw new Error(
      'Sync requires an unmarked directory or a version 3 registry. Keep existing version 1 and 2 workspaces intact.',
    );
  const current = saved === undefined ? [] : parseMixedWorkspace(saved).apps;
  const members = workspaceMembers(
    await optional('package.json'),
    await optional('pnpm-workspace.yaml'),
    await optional('Cargo.toml'),
  );
  const candidates: Candidate[] = [];
  const conflicts: string[] = [];
  const ignored = SRIJIKA_IGNORED_PROJECT_DIRECTORIES;
  let remaining = 65536;
  let directories = 0;
  async function visit(root: string, depth: number) {
    if (depth > 12 || ++directories > 8192)
      throw new Error('Workspace sync exceeds 12 levels or 8192 directories.');
    checkPath(root);
    const entries = await fs.readDirectory(root, {
      maximumEntries: remaining,
      entryLimitLabel: 65536,
      ignoredSymlinkNames: ignored,
    });
    remaining -= entries.length;
    const files = new Set(entries.filter((e) => e.isFile()).map((e) => e.name));
    if (!root) files.delete(manifest);
    const marker = markerKind(files);
    if (!root && marker) throw new Error('Select an unmarked parent directory for workspace sync.');
    if (root) {
      const parts = root.split('/');
      const member = members.some((group) => group.matches(parts) && files.has(group.marker));
      const existing = current.find((app) => app.root === root);
      let kind: MixedApp['kind'] | undefined = marker === 'workspace' ? 'service' : marker;
      if (
        !kind &&
        (member || existing?.kind === 'package' || move?.endsWith('=' + root)) &&
        mixedPackageMarkers.some((name) => files.has(name))
      )
        kind = 'package';
      if (kind) {
        if (candidates.length === 128) throw new Error('Workspace sync exceeds 128 applications.');
        for (const group of members) if (files.has(group.marker)) group.required.delete(root);
        for (const name of metadataFiles) {
          if (!files.has(name)) continue;
          const source = await read(posix.join(root, name));
          if (name === manifest && version(source) !== 2)
            conflicts.push('Only version 2 services can be nested. Review ' + root + '.');
        }
        candidates.push({ root, kind });
        return;
      }
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || ignored.has(entry.name)) continue;
      await visit(posix.join(root, entry.name), depth + 1);
    }
  }
  await visit('', 0);
  for (const group of members)
    for (const path of group.required)
      conflicts.push('Missing or unrecognized workspace member: ' + path);
  return { hash, saved, current, candidates, conflicts };
}

async function plan(fs: SrijikaProjectFileSystem, move?: string) {
  const { hash, saved, current, candidates, conflicts } = await scan(fs, move);
  const pending = new Map(candidates.map((app) => [app.root, app]));
  const apps: MixedApp[] = [];
  const removed: MixedApp[] = [];
  const moved: { id: string; from: string; to: string }[] = [];
  const added: MixedApp[] = [];
  for (const app of current) {
    const found = pending.get(app.root);
    if (found) {
      pending.delete(app.root);
      if (found.kind !== app.kind)
        conflicts.push('Project kind changed at ' + app.root + '. Review its markers.');
      apps.push(app);
      continue;
    }
    try {
      await fs.inspectDirectory(app.root);
      conflicts.push('Existing root is hidden or has no matching marker: ' + app.root);
      continue;
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    }
    if (move?.startsWith(app.id + '=')) {
      const to = move.slice(app.id.length + 1);
      if (pending.get(to)?.kind !== app.kind || current.some((other) => other.root === to))
        throw new Error('Move requires a new, independent root of the same kind.');
      moved.push({ id: app.id, from: app.root, to });
      apps.push({ ...app, root: to });
      pending.delete(to);
    } else removed.push(app);
  }
  if (move !== undefined && !moved.length)
    throw new Error('Use --move <missing-id>=<new-relative-root>.');
  for (const candidate of pending.values()) {
    const app = { ...candidate, id: mixedId(candidate.root) };
    const previous = [...apps, ...removed].find((other) => other.id === app.id);
    if (previous)
      conflicts.push(
        'Duplicate ID ' +
          app.id +
          ' for ' +
          previous.root +
          ' and ' +
          app.root +
          '. Assign a unique ID in the registry.',
      );
    added.push(app);
    apps.push(app);
  }
  for (const app of removed)
    if (added.some((candidate) => candidate.kind === app.kind))
      conflicts.push(
        'Possible rename of ' +
          app.id +
          '. Repeat with --move ' +
          app.id +
          '=<new-relative-root> or review the registry manually.',
      );
  if (!apps.length)
    conflicts.push('No supported roots remain. Review the directory and workspace metadata.');
  const next: MixedWorkspace = { version: 3, apps };
  const source = JSON.stringify(next, null, 2) + '\n';
  if (Buffer.byteLength(source) > fileLimit) throw new Error('Workspace registry exceeds 256 KiB.');
  if (!conflicts.length) await validateMixedWorkspace(fs, parseMixedWorkspace(source));
  const revision = hash.update(JSON.stringify([source, conflicts])).digest('hex');
  const changedFiles =
    !conflicts.length && (added.length || removed.length || moved.length) ? [manifest] : [];
  return { saved, source, report: { revision, added, removed, moved, conflicts, changedFiles } };
}

export async function syncMixedWorkspace(request: { root: string; move?: string; apply?: string }) {
  const fs = await SrijikaProjectFileSystem.open(request.root);
  const { source, saved, report } = await plan(fs, request.move);
  if (request.apply === undefined) return { ...report, applied: false };
  if (request.apply !== report.revision) throw new Error(stale);
  if (report.conflicts.length) throw new Error('Resolve workspace sync conflicts before applying.');
  if (report.changedFiles.length) {
    const target = fs.resolve(manifest);
    const temp = target + '.srijika-' + randomUUID() + '.tmp';
    const mode = saved === undefined ? 0o600 : (await fs.inspectRegularFile(manifest)).mode & 0o777;
    const handle = await open(temp, 'wx', mode);
    try {
      try {
        await handle.writeFile(source);
      } finally {
        await handle.close();
      }
      if ((await plan(fs, request.move)).report.revision !== request.apply) throw new Error(stale);
      if ((await fs.readText(temp, fileLimit)).source !== source) throw new Error(stale);
      if (saved === undefined) await link(temp, target);
      else {
        if ((await fs.readText(manifest, fileLimit)).source !== saved) throw new Error(stale);
        await rename(temp, target);
      }
    } finally {
      await rm(temp, { force: true });
    }
  }
  return { ...report, applied: true };
}
