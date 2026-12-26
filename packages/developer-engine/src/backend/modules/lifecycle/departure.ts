import { managedServer } from '../../admin-access.js';
import { protectedModules } from '../activation/state.js';
import { catalog } from '../catalog.js';
import { digest, readCurrent, writePlan, type ModuleChange } from '../files.js';
import { activeModuleNames, type State } from '../planner.js';
import { common, registry } from '../runtime.js';
import { readInstallation } from './inspection.js';
import { nativeDeparture, nativeShared } from './native-departure.js';
import { resourceFiles } from './ownership.js';
import { localReferences } from './references.js';

type Action = 'remove' | 'eject';
type Options = { app?: string };

async function assess(root: string, name: string, action: Action, options: Options) {
  if (action !== 'remove' && action !== 'eject') throw new Error('Choose remove or eject.');
  const snapshot = await readInstallation(root, options);
  const { fs, app, prefix, report, data, hashes, lock } = snapshot;
  const item = catalog.find((m) => m.name === name);
  const entry = report.modules.find((m) => m.name === name);
  if (!item || !entry) throw new Error('Module is not installed. Check module status.');
  const base = prefix + 'src/shared/modules/';
  const index = base + 'index.ts';
  const host = prefix + 'srijika.server.ts';
  const blockers: string[] = [];
  const targets = [name, name.replaceAll('-', '_')].map((dir) => base + dir + '/');
  const resources = resourceFiles(item)
    .map((r) => prefix + r.path)
    .filter((path) => Object.hasOwn(data.files, path));
  const exclusive = report.files.filter(
    (f) =>
      targets.some((dir) => f.path.startsWith(dir)) ||
      f.path.endsWith('/app/modules/' + name + '/page.tsx'),
  );
  const native = report.target !== 'typescript';
  const shared =
    report.target === 'typescript'
      ? [...Object.keys(common).map((file) => base + file), index, host].filter((path) =>
          Object.hasOwn(data.files, path),
        )
      : nativeShared(data, prefix, report.target);
  if (protectedModules.has(name))
    blockers.push('Identity, authorization and audit must remain managed.');
  if (entry.ejected) blockers.push('Source already belongs to the project.');
  if (!entry.ejected && action === 'remove' && entry.version < item.version)
    blockers.push('Review an upgrade before removing source without a matching bundled template.');
  if (action === 'eject' && !entry.enabled)
    blockers.push('Enable the module before transferring ownership.');
  if (action === 'remove' && entry.consumers.length)
    blockers.push('Installed dependents: ' + entry.consumers.join(', '));
  const ejectedDirs = native
    ? (data.ejected ?? []).map((id) => base + id.replaceAll('-', '_') + '/')
    : [];
  for (const file of report.files) {
    if (file.status === 'missing' && !ejectedDirs.some((dir) => file.path.startsWith(dir)))
      blockers.push('Missing file: ' + file.path);
    if (
      file.status === 'edited' &&
      (shared.includes(file.path) ||
        (action === 'remove' && exclusive.includes(file)) ||
        (native && resources.includes(file.path)))
    )
      blockers.push('Review local edits in ' + file.path);
  }
  const nativePlan =
    report.target === 'typescript'
      ? undefined
      : await nativeDeparture(
          snapshot,
          report.target,
          name,
          action,
          exclusive.map((file) => file.path),
        );
  let registration;
  if (nativePlan) {
    blockers.push(...nativePlan.blockers);
    registration = nativePlan.registration;
  } else {
    const managed =
      ((!!data.files[host] && hashes[host] === data.files[host]) ||
        (!!prefix &&
          snapshot.selection?.auth === 'builtin' &&
          (await readCurrent(fs, host)) === managedServer)) &&
      (await readCurrent(fs, prefix + 'srijika.server.mjs')) === undefined;
    if (!managed) blockers.push('Custom or missing server. Review registration manually.');
    registration = { managed, path: index };
  }
  const { affected, revision } =
    action === 'remove' && report.target === 'typescript'
      ? await localReferences(
          fs,
          name,
          index,
          exclusive.map((f) => f.path),
        )
      : { affected: [], revision: null };
  for (const path of affected) blockers.push('Review external or unresolved import in ' + path);
  const impact = {
    action,
    module: name,
    version: entry.version,
    app,
    target: report.target,
    enabled: entry.enabled,
    dependencies: entry.dependencies,
    consumers: entry.consumers,
    exclusive,
    shared,
    resources,
    localEdits: report.files.filter((file) => file.status === 'edited').map((file) => file.path),
    registration,
    lock,
    blockers,
    notes: [
      'Keep resource declarations, database records and migration history. Review any schema changes separately.',
      action === 'remove'
        ? native
          ? 'Review external callers, rebuild the native service and restart after removal.'
          : 'Review external callers and dashboard links. Rebuild and restart after removal.'
        : 'The project takes over source and pages. Keep the existing license and notices with your copy.',
    ],
  };
  return { impact, snapshot, revision: nativePlan?.revision ?? revision, index, nativePlan };
}

export async function inspectModuleImpact(
  root: string,
  name: string,
  action: Action,
  options: Options = {},
) {
  return (await assess(root, name, action, options)).impact;
}

function detach(next: State, name: string) {
  delete next.modules[name];
  if (next.disabled) {
    next.disabled = next.disabled.filter((id) => id !== name);
    if (!next.disabled.length) delete next.disabled;
  }
  next.retained = [...(next.retained ?? []), name];
}

async function review(root: string, name: string, action: Action, options: Options) {
  const { impact, snapshot, revision, index, nativePlan } = await assess(
    root,
    name,
    action,
    options,
  );
  const { fs, current, data, lock, hashes, selection } = snapshot;
  if (impact.blockers.length || current === undefined)
    throw new Error('Blocked module plan. ' + impact.blockers.join(' '));
  const next: State = {
    ...data,
    version: 2,
    modules: { ...data.modules },
    files: { ...data.files },
  };
  const changes: ModuleChange[] = [];
  if (action === 'eject') {
    next.ejected = [...(next.ejected ?? []), name];
  } else {
    detach(next, name);
    for (const { path } of impact.exclusive) {
      changes.push({ path, status: 'remove', current: data.files[path]! });
      delete next.files[path];
    }
    if (nativePlan) {
      for (const change of nativePlan.changes) {
        if (change.status === 'remove') delete next.files[change.path];
        else next.files[change.path] = digest(change.source);
        changes.push(change);
      }
    } else {
      const source = registry(activeModuleNames(next));
      next.files[index] = digest(source);
      if (next.files[index] !== data.files[index])
        changes.push({
          path: index,
          source,
          status: 'update',
          current: data.files[index]!,
          edited: false,
        });
    }
  }
  changes.push({
    path: lock,
    source: JSON.stringify(next, null, 2) + '\n',
    current: digest(current),
    status: 'update',
    edited: false,
  });
  const planId = digest(JSON.stringify([fs.root, selection, impact, hashes, revision, changes]));
  return {
    fs,
    changes,
    preview: { ...impact, files: changes.map(({ path, status }) => ({ path, status })), planId },
  };
}

export async function planModuleDeparture(
  root: string,
  name: string,
  action: Action,
  options: Options = {},
) {
  return (await review(root, name, action, options)).preview;
}

export async function applyModuleDeparture(
  root: string,
  name: string,
  action: Action,
  planId: string,
  options: Options = {},
) {
  const { fs, changes, preview } = await review(root, name, action, options);
  if (planId !== preview.planId) throw new Error('Stale module plan. Preview changes again.');
  await writePlan(fs, changes);
  return preview;
}
