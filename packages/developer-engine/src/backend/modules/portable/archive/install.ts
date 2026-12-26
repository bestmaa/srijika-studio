import { mkdir, rmdir } from 'node:fs/promises';
import { SrijikaProjectFileSystem } from '../../../../project-filesystem.js';
import { backendScope } from '../../../selection.js';
import { digest, readCurrent, writePlan } from '../../files.js';
import { state } from '../../planner.js';
import { moduleMigration } from '../../preview.js';
import { featureOwner } from '../feature/scope.js';
import { planPortableModules } from '../plan.js';
import { installed, present, recordName } from './installed.js';
import { create, readArchive } from './pack.js';

export interface ArchiveOptions {
  bindings?: readonly string[];
  sha256?: string;
}

export async function archiveDestination(root: string, path: string, options: ArchiveOptions) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const { receipt, contents, sha256 } = await readArchive(fs, path);
  if (options.sha256 !== undefined && options.sha256 !== sha256)
    throw new Error('The trusted archive digest does not match.');
  const { feature, manifest, notices } = receipt;
  const { registry, app, prefix, host, allowsPath, policy } = await featureOwner(fs.root, feature);
  if (!manifest.files.every((file) => allowsPath(file.path)))
    throw new Error('Review destination disclosure rules.');
  const api =
    app.kind === 'api'
      ? await backendScope(fs.resolve(host ?? (registry.source === 'service' ? '.' : app.root)))
      : undefined;
  const target = api?.target ?? 'typescript';
  const managed = api && api.mode !== 'architecture-only';
  const dir = prefix + 'srijika.portable';
  const record = dir + '/' + recordName(manifest.name);
  return {
    fs,
    receipt,
    contents,
    sha256,
    feature,
    manifest,
    notices,
    registry,
    app,
    prefix,
    policy,
    api,
    target,
    managed,
    dir,
    record,
    allowsPath,
  };
}

async function inspect(root: string, path: string, options: ArchiveOptions) {
  const {
    fs,
    receipt,
    contents,
    sha256,
    feature,
    manifest,
    notices,
    registry,
    app,
    prefix,
    policy,
    api,
    target,
    managed,
    dir,
    record,
  } = await archiveDestination(root, path, options);
  const { prior, budget, count } = await installed(fs, dir, feature);
  const existing = prior.find((item) => item.manifest.name === manifest.name);
  const unchanged = existing?.integrity === receipt.integrity;
  const catalog = prior.map((item) => item.manifest);
  if (!unchanged) catalog.push(manifest);
  const bindings = options.bindings ?? [];
  const { diagnostics: blockers } = planPortableModules(
    catalog,
    catalog.map((item) => item.name),
    target,
    bindings,
  );
  if (!managed && manifest.resources.length)
    blockers.push('Install resource declarations in a managed backend.');
  if (!unchanged && (await present(fs, feature)))
    blockers.push('The destination feature already exists.');
  const lock = await readCurrent(fs, prefix + 'srijika.modules.json');
  const tracked = Object.keys(state(lock).files);
  if (
    tracked.some((p) =>
      [p, prefix + p].some((file) => file.toLowerCase().startsWith((feature + '/').toLowerCase())),
    )
  )
    blockers.push('The bundled module lock claims this feature.');
  const writes = unchanged
    ? []
    : [
        ...manifest.files.map(({ path }, i) => create(path, contents[i]!)),
        create(record, JSON.stringify(receipt) + '\n'),
      ];
  if (
    catalog.length > 128 ||
    writes.length + count > 4096 ||
    writes.reduce((total, file) => total + Buffer.byteLength(file.source), 0) > budget
  )
    blockers.push('The installation exceeds the portable module review limit.');
  const preview =
    managed && api && !blockers.length && !unchanged
      ? await moduleMigration(api.apiRoot, target, writes, prefix, manifest.resources)
      : undefined;
  const plan = {
    sha256,
    target,
    feature,
    manifest,
    notices,
    record,
    unchanged,
    blockers,
    migration: preview ? { ...preview.migration, directory: app.root } : null,
  };
  const planId = blockers.length
    ? undefined
    : digest(
        JSON.stringify([
          fs.root,
          path,
          plan,
          registry,
          bindings,
          prior.map((item) => item.integrity),
          preview?.history,
          policy.revision,
          lock,
        ]),
      );
  return { fs, prefix, writes, plan: { ...plan, ...(planId && { planId }) } };
}

export async function planArchiveInstall(root: string, path: string, options: ArchiveOptions = {}) {
  return (await inspect(root, path, options)).plan;
}

export async function applyArchiveInstall(
  root: string,
  path: string,
  id: string,
  options: ArchiveOptions = {},
) {
  const { fs, prefix, plan } = await inspect(root, path, options);
  if (!id || id !== plan.planId)
    throw new Error('Missing, blocked or stale archive plan. Review a fresh preview.');
  if (plan.unchanged) return plan;
  // Serialize catalog checks across processes, including different archives for the same feature.
  const lock = fs.resolve(prefix + 'srijika.portable.lock');
  await fs.inspectDirectory(prefix || '.');
  await mkdir(lock, { mode: 0o700 });
  try {
    const current = await inspect(fs.root, path, options);
    if (current.plan.planId !== id) throw new Error('Stale archive plan. Review a fresh preview.');
    await writePlan(fs, current.writes);
    return plan;
  } finally {
    await rmdir(lock);
  }
}
