import { mkdir, rmdir } from 'node:fs/promises';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { sourceRevision } from '../backend/modules/connector/inventory.js';
import { digest, writePlan, readCurrent, type ModuleChange } from '../backend/modules/files.js';
import { localReferences } from '../backend/modules/lifecycle/references.js';
import { moduleMigration } from '../backend/modules/preview.js';
import type { ProductPackOptions } from '../product-packs/index.js';
import { selection, type PackAction } from './state.js';
import { contents, guardOwnership } from './contents.js';
export { packActions, type PackAction } from './state.js';

function diff(old: Map<string, string>, next: Map<string, string>) {
  const result: ModuleChange[] = [];
  for (const path of [...new Set([...old.keys(), ...next.keys()])].sort()) {
    const source = next.get(path),
      previous = old.get(path);
    if (previous === source) continue;
    if (source === undefined) result.push({ path, status: 'remove', current: digest(previous!) });
    else
      result.push({
        path,
        status: previous === undefined ? 'create' : 'update',
        edited: false,
        current: previous === undefined ? null : digest(previous),
        source,
      });
  }
  return result;
}

async function prepare(
  root: string,
  path: string,
  action: PackAction,
  options: ProductPackOptions,
) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const revision = await sourceRevision(fs);
  const { record, source, next, selected, old, before, after, saved } = await selection(
    fs,
    path,
    action,
    options,
  );
  const blockers: string[] = [];
  const prior = await contents(fs, before);
  const future = await contents(fs, after);
  await guardOwnership(fs, prior, future, selected, blockers, action === 'enable');
  if (source) prior.files.set(record, source);
  if (next) future.files.set(record, next);
  const files = diff(prior.files, future.files);
  if (files.length > 4096) throw new Error('Pack change exceeds the reviewed file limit.');
  for (const file of new Set([...prior.files.keys(), ...future.files.keys()])) {
    const current = await readCurrent(fs, file);
    if (
      current !== prior.files.get(file) ||
      (current !== undefined && (await fs.inspectRegularFile(file)).nlink !== 1)
    )
      blockers.push('Keep the local edit and resolve the conflict in ' + file + '.');
  }
  const deleted = files.filter((f) => f.status === 'remove').map((f) => f.path);
  const removedSources = deleted.filter((file) => /\.[cm]?[jt]sx?$/iu.test(file));
  if (removedSources.length) {
    const { affected } = await localReferences(fs, selected.manifest.name, '', removedSources);
    const references = affected.filter((file) => !future.files.has(file));
    if (references.length)
      blockers.push('Review ' + references.length + ' external references before removing source.');
  }
  const destinations = [...prior.destinations, ...future.destinations];
  const migrations = [];
  if (!blockers.length)
    for (const prefix of new Set(destinations.map((d) => d.prefix))) {
      const group = destinations.filter((d) => d.prefix === prefix);
      const sample = group[0]!;
      const resources = [...new Set(group.flatMap((d) => d.manifest.resources))].sort();
      if (!sample.managed || !sample.api || !resources.length) continue;
      const proposed = files.filter((f) => f.status !== 'remove');
      const pending = await moduleMigration(
        sample.api.apiRoot,
        sample.target,
        proposed,
        prefix,
        resources,
        deleted,
      );
      migrations.push({
        ...pending.migration,
        directory: sample.app.root,
        history: pending.history,
      });
    }
  const migrationDigest = migrations.some((m) => m.sql.length)
    ? digest(JSON.stringify(migrations))
    : null;
  const breaking: string[] = [];
  for (const { manifest } of prior.destinations) {
    const updated = future.destinations.find((d) => d.manifest.name === manifest.name)?.manifest;
    if (!updated) breaking.push('Remove module ' + manifest.name + '.');
    else if (updated.version !== manifest.version)
      breaking.push(
        'Review contract ' + manifest.name + ' ' + manifest.version + ' → ' + updated.version + '.',
      );
    for (const permission of manifest.permissions)
      if (!updated?.permissions.includes(permission))
        breaking.push('Remove permission ' + permission + '.');
  }
  const recoveryDigest = action === 'install' ? null : (old?.digest ?? null);
  const report = {
    version: 1,
    action,
    revision,
    name: selected.manifest.name,
    target: selected.target,
    release: selected.manifest.version,
    digest: selected.digest,
    previousDigest: old?.digest ?? null,
    recoveryDigest,
    recovery:
      action === 'remove'
        ? 'Install the previous local manifest.'
        : action === 'disable'
          ? 'Enable the pinned local pack.'
          : action === 'enable'
            ? 'Disable the same pack.'
            : action === 'install'
              ? 'Remove the pack with a fresh plan.'
              : 'Roll back using the previous pinned manifest.',
    modules: selected.order,
    permissions: future.destinations.flatMap((d) => d.manifest.permissions),
    setup: future.destinations.flatMap((d) => d.manifest.setup),
    notices: future.destinations.flatMap((d) => d.notices),
    active: !!after,
    previousPath: saved?.current.path ?? null,
    files: files.map((f) => ({
      path: f.path,
      status: f.status,
      previous: f.current,
      incoming: f.status === 'remove' ? null : digest(f.source),
    })),
    breaking,
    blockers,
    migrations,
    migrationDigest,
  };
  const planId = blockers.length
    ? null
    : digest(
        JSON.stringify([
          fs.root,
          path,
          report,
          selected.bindings,
          destinations.map((d) => [d.registry, d.policy.revision]),
        ]),
      );
  const prefixes = [...new Set(destinations.map((d) => d.prefix))].sort();
  const projection = blockers.length
    ? undefined
    : { files, locks: prefixes.map((prefix) => prefix + 'srijika.portable.lock') };
  if ((await sourceRevision(fs, projection)) !== revision)
    throw new Error('The project changed while planning. Inspect it again.');
  return {
    fs,
    files,
    prefixes,
    plan: { ...report, planId },
  };
}

export async function planProductPackChange(
  root: string,
  path: string,
  action: PackAction,
  options: ProductPackOptions = {},
) {
  return (await prepare(root, path, action, options)).plan;
}

export async function applyProductPackChange(
  root: string,
  path: string,
  action: PackAction,
  planId: string,
  options: ProductPackOptions & { migrationConsent?: string } = {},
  beforeWrite?: () => void,
) {
  const first = await prepare(root, path, action, options);
  const check = (plan: typeof first.plan) => {
    if (!planId || plan.planId !== planId)
      throw new Error('Missing, blocked or stale pack approval. Preview again.');
    if ((options.migrationConsent ?? null) !== plan.migrationDigest)
      throw new Error('Review the separate migration digest. No SQL runs during a pack change.');
  };
  check(first.plan);
  const locks: string[] = [];
  try {
    for (const prefix of first.prefixes) {
      await first.fs.inspectDirectory(prefix || '.');
      const lock = first.fs.resolve(prefix + 'srijika.portable.lock');
      await mkdir(lock, { mode: 0o700 });
      locks.push(lock);
    }
    const reviewed = await prepare(root, path, action, options);
    check(reviewed.plan);
    beforeWrite?.();
    await writePlan(reviewed.fs, reviewed.files);
    return reviewed.plan;
  } finally {
    for (const lock of locks.reverse()) await rmdir(lock);
  }
}
