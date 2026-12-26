import { mkdir, rmdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import semver from 'semver';
import { describeFile, digest, readCurrent, type PlannedFile } from '../../files.js';
import { writeModuleUpgrade } from '../../recovery.js';
import { moduleMigration } from '../../preview.js';
import { state } from '../../planner.js';
import {
  moduleCore,
  moduleUpgradeTests,
  type ModuleUpdateOptions,
} from '../../upgrade-evidence.js';
import { planPortableModules } from '../plan.js';
import { archiveDestination, type ArchiveOptions } from './install.js';
import { installed, present } from './installed.js';

export type ArchiveUpgradeOptions = ArchiveOptions &
  ModuleUpdateOptions & {
    version?: string;
    name?: string;
  };

async function inspect(root: string, path: string, options: ArchiveUpgradeOptions) {
  const {
    fs,
    receipt,
    contents,
    sha256,
    feature,
    manifest,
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
  } = await archiveDestination(root, path, options);
  const { prior, budget, count, reviewEdited } = await installed(fs, dir, feature, manifest.name);
  const previous = prior.find((item) => item.manifest.name === manifest.name);
  if (!previous || previous.feature !== feature)
    throw new Error('Choose an upgrade archive matching an installed module and feature path.');
  const old = previous.manifest;
  const unchanged = previous.integrity === receipt.integrity;
  const all = prior.map((item) =>
    item.manifest.name === manifest.name ? manifest : item.manifest,
  );
  const bindings = options.bindings ?? [];
  const { diagnostics: blockers } = planPortableModules(
    all,
    all.map((item) => item.name),
    target,
    bindings,
  );
  if (reviewEdited)
    blockers.push('Restore the managed files to verify the installed receipt before upgrading.');
  if (options.name !== undefined && options.name !== manifest.name)
    blockers.push('The archive belongs to a different module.');
  if (options.version !== undefined && options.version !== manifest.version)
    blockers.push('The archive does not contain the requested release.');
  if (
    !unchanged &&
    (semver.major(manifest.version) !== semver.major(old.version) ||
      (semver.major(old.version) === 0 &&
        semver.minor(manifest.version) !== semver.minor(old.version)) ||
      !semver.gt(manifest.version, old.version) ||
      semver.prerelease(manifest.version))
  )
    blockers.push('The release is not a forward stable update on this compatibility line.');
  if (manifest.permissions.some((permission) => !old.permissions.includes(permission)))
    blockers.push('Review new permissions before updating this module.');
  if (!managed && manifest.resources.length)
    blockers.push('Upgrade resource declarations in a managed backend.');
  if (old.resources.some((resource) => !manifest.resources.includes(resource)))
    blockers.push('Keep existing resource declarations. Plan schema retirement separately.');

  const previousFiles = new Map(old.files.map(({ path, sha256 }) => [path, sha256]));
  const assets = new Set(manifest.files.map(({ path }) => path));
  if (old.files.some(({ path }) => !allowsPath(path)))
    throw new Error('Review destination disclosure rules.');
  for (const { path } of old.files) {
    if (!assets.has(path)) blockers.push('The release removes a managed file: ' + path);
  }
  const lock = await readCurrent(fs, prefix + 'srijika.modules.json');
  if (
    Object.keys(state(lock).files).some((p) =>
      [p, prefix + p].some((file) => file.toLowerCase().startsWith((feature + '/').toLowerCase())),
    )
  )
    blockers.push('The bundled module lock claims this feature.');

  const files: PlannedFile[] = [];
  const changes = [];
  for (const [{ path, sha256: incoming }, source] of manifest.files.map(
    (file, i) => [file, contents[i]!] as const,
  )) {
    const base = previousFiles.get(path);
    if (!base) await present(fs, path);
    if ((await fs.isRegularFile(path)) && (await fs.inspectRegularFile(path)).nlink !== 1)
      throw new Error('Managed source must not be hard-linked.');
    const file = await describeFile(fs, path, source, base);
    if (base && file.edited) {
      blockers.push(
        (base === incoming ? 'Local edit in managed output: ' : 'Three-way conflict: ') + path,
      );
    } else if (file.status === 'conflict')
      blockers.push('Destination file already exists: ' + path);
    files.push(file);
    changes.push({
      path,
      status: file.status,
      ...(file.edited && { base: base ?? null, local: file.current, incoming }),
    });
  }
  const core = await moduleCore(fs, app.root, target, options.core);
  blockers.push(...core.blockers);
  const recordSource = JSON.stringify(previous) + '\n';
  if (!unchanged)
    files.push({
      path: record,
      status: 'update',
      current: digest(recordSource),
      edited: false,
      source: JSON.stringify(receipt) + '\n',
    });
  if (
    files.length + count > 4096 ||
    files.reduce((total, file) => total + Buffer.byteLength(file.source), 0) > budget
  )
    blockers.push('The upgrade exceeds the portable module review limit.');
  const pending =
    managed && api && !blockers.length && !unchanged
      ? await moduleMigration(api.apiRoot, target, files, prefix, manifest.resources)
      : undefined;
  const migration = pending ? { ...pending.migration, directory: app.root } : null;
  if (migration?.sql.length && options.migrations === 'block')
    blockers.push('Update policy blocks proposals with pending migrations.');
  const verification = await moduleUpgradeTests(
    fs,
    files.filter(({ status }) => status !== 'unchanged').map(({ path }) => path),
  );
  const plan = {
    target,
    name: manifest.name,
    from: old.version,
    to: manifest.version,
    sha256,
    feature,
    record,
    core: core.core,
    unchanged,
    blockers,
    classification: blockers.length
      ? 'blocked'
      : migration?.sql.length
        ? 'migration-review'
        : 'source-only',
    dependents: prior
      .filter(({ manifest: candidate }) =>
        candidate.dependencies.some((pin) => pin.name === manifest.name),
      )
      .map(({ manifest }) => ({ name: manifest.name, version: manifest.version })),
    versions: all.map(({ name, version }) => ({ name, version })),
    files: unchanged ? changes : [...changes, { path: record, status: 'update' }],
    migration,
    verification,
  };
  const planId =
    !blockers.length &&
    digest(
      JSON.stringify([
        fs.root,
        path,
        plan,
        registry,
        bindings,
        prior.map((item) => item.integrity),
        files.map((f) => f.current),
        pending?.history,
        policy.revision,
        lock,
        core.fingerprint,
        options,
      ]),
    );
  return { fs, files, prefix, api: api?.apiRoot, plan: { ...plan, ...(planId && { planId }) } };
}

export async function planArchiveUpgrade(
  root: string,
  path: string,
  options: ArchiveUpgradeOptions = {},
) {
  return (await inspect(root, path, options)).plan;
}

export async function applyArchiveUpgrade(
  root: string,
  path: string,
  id: string,
  options: ArchiveUpgradeOptions = {},
) {
  const first = await inspect(root, path, options);
  if (!id || id !== first.plan.planId)
    throw new Error('Stale or blocked archive upgrade. Review again.');
  if (first.plan.unchanged) return first.plan;
  const lock = first.fs.resolve(first.prefix + 'srijika.portable.lock');
  await first.fs.inspectDirectory(dirname(lock));
  await mkdir(lock, { mode: 0o700 });
  try {
    const current = await inspect(root, path, options);
    if (id !== current.plan.planId) throw new Error('Stale archive upgrade. Review again.');
    const recoveryId = await writeModuleUpgrade(current.fs, current.files, {
      ...(current.api && { api: current.api }),
      portableLock: first.prefix + 'srijika.portable.lock',
    });
    return { ...current.plan, recoveryId };
  } finally {
    await rmdir(lock);
  }
}
