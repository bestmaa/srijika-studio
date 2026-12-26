import { catalog } from './catalog.js';
import type { ModuleDefinition } from './definition.js';
import { digest } from './files.js';
import { readInstallation } from './lifecycle/inspection.js';
import { planInstall, type AddOptions } from './planner.js';
import { writeModuleUpgrade } from './recovery.js';
import { moduleCore, moduleUpgradeTests, type ModuleUpdateOptions } from './upgrade-evidence.js';

export type BundledUpgradeOptions = AddOptions & ModuleUpdateOptions & { version?: number };

export async function reviewBundledUpgrade(
  root: string,
  name: string,
  options: BundledUpgradeOptions,
  definitions: readonly ModuleDefinition[],
) {
  const snapshot = await readInstallation(root, options, definitions);
  const { fs, prefix, api, report } = snapshot;
  const current = report.modules.find((item) => item.name === name);
  const release = definitions.find((item) => item.name === name);
  if (!current || !release) throw new Error('Choose an installed bundled module.');
  const blockers: string[] = [];
  if (current.ejected) blockers.push('The project owns this module and its pinned version.');
  if (options.version !== undefined && options.version !== release.version)
    blockers.push('The current Srijika release does not contain the requested module version.');
  if (release.version > current.version + 1)
    blockers.push('Use a release containing the next template version before upgrading further.');
  const core = await moduleCore(fs, prefix || '.', report.target, options.core);
  blockers.push(...core.blockers);
  let staged;
  if (!blockers.length) {
    try {
      staged = await planInstall(root, name, options, definitions, true);
    } catch (error) {
      blockers.push(error instanceof Error ? error.message : 'Cannot plan this module upgrade.');
    }
  }
  const changes =
    staged?.files.map(({ path, status, current, edited, source }) => {
      const base = snapshot.data.files[path];
      const incoming = digest(source);
      const conflict = status === 'conflict';
      if (conflict)
        blockers.push((edited ? 'Three-way conflict: ' : 'Destination conflict: ') + path);
      return {
        path,
        status,
        ...(edited && { base: base ?? null, local: current, incoming }),
      };
    }) ?? [];
  const migration = staged?.migration ?? null;
  if (migration?.sql.length && options.migrations === 'block')
    blockers.push('Update policy blocks proposals with pending migrations.');
  const verification = await moduleUpgradeTests(
    fs,
    changes.filter(({ status }) => status !== 'unchanged').map(({ path }) => path),
  );
  const plan = {
    target: report.target,
    app: report.app,
    name,
    from: current.version,
    to: release.version,
    core: core.core,
    blockers,
    classification: blockers.length
      ? 'blocked'
      : migration?.sql.length
        ? 'migration-review'
        : 'source-only',
    unchanged: !changes.some(({ status }) => status !== 'unchanged'),
    dependents: current.consumers,
    versions: staged?.versions ?? snapshot.data.modules,
    files: changes,
    migration,
    verification,
    registration: staged?.registration ?? null,
  };
  const planId =
    !blockers.length &&
    staged &&
    digest(JSON.stringify([staged.planId, plan, options.migrations ?? 'review', core.fingerprint]));
  return {
    fs,
    api,
    prefix,
    files: staged?.files ?? [],
    plan: { ...plan, ...(planId && { planId }) },
  };
}

export async function planBundledUpgrade(
  root: string,
  name: string,
  options: BundledUpgradeOptions = {},
) {
  return (await reviewBundledUpgrade(root, name, options, catalog)).plan;
}

export async function applyBundledUpgrade(
  root: string,
  name: string,
  id: string,
  options: BundledUpgradeOptions = {},
) {
  const result = await reviewBundledUpgrade(root, name, options, catalog);
  if (!id || id !== result.plan.planId)
    throw new Error('Stale or blocked module upgrade. Review again.');
  if (result.plan.unchanged) return result.plan;
  const recoveryId = await writeModuleUpgrade(result.fs, result.files, { api: result.api });
  return { ...result.plan, recoveryId };
}
