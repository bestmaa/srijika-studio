import { digest, readCurrent, writePlan, type PlannedFile } from '../files.js';
import { readInstallation } from '../lifecycle/inspection.js';
import { activeModuleNames, type State } from '../planner.js';
import { common, registry } from '../runtime.js';
import { nativeLifecycle } from '../support.js';
import { checkDependencies, protectedModules } from './state.js';

type Action = 'enable' | 'disable';
type Options = { app?: string };

function transition(data: State, name: string, action: Action) {
  if (action !== 'enable' && action !== 'disable') throw new Error('Choose enable or disable.');
  if (!Object.hasOwn(data.modules, name)) throw new Error('Module is not installed: ' + name);
  if (data.ejected?.includes(name)) throw new Error('Ejected modules are managed by the project.');
  const disabled = new Set(data.disabled);
  if (action === 'disable') disabled.add(name);
  else disabled.delete(name);
  const next: State = { ...data, version: 2, files: { ...data.files } };
  if (disabled.size) next.disabled = [...disabled];
  else delete next.disabled;
  checkDependencies(next);
  if (protectedModules.has(name))
    throw new Error('Identity, authorization and audit routes must remain enabled.');
  return next;
}

async function review(root: string, name: string, action: Action, options: Options) {
  const { fs, app, prefix, data, lock, current, selection, report, hashes } =
    await readInstallation(root, options);
  if (report.target !== 'typescript' && !nativeLifecycle[report.target][action])
    throw new Error(
      'Cannot ' +
        action +
        ' a ' +
        report.target +
        ' module: the host owns native operation dispatch. Activation applies to managed TypeScript routes.',
    );
  if (current === undefined) throw new Error('No module installation found.');
  const next = transition(data, name, action);
  const base = prefix + 'src/shared/modules/';
  const index = base + 'index.ts';
  const before = registry(activeModuleNames(data));
  for (const [file, source] of Object.entries({ ...common, 'index.ts': before })) {
    const path = base + file;
    if (hashes[path] !== digest(source) || hashes[path] !== data.files[path])
      throw new Error('Missing or modified module dispatcher: ' + path);
  }
  for (const file of report.files) {
    if (file.status === 'missing' && file.path.startsWith(prefix + 'src/'))
      throw new Error('Missing module source: ' + file.path);
  }
  const host = [];
  for (const entry of ['srijika.server.ts', 'srijika.server.mjs']) {
    const source = await readCurrent(fs, prefix + entry);
    host.push(source === undefined ? null : digest(source));
  }
  const after = registry(activeModuleNames(next));
  const changed = before !== after;
  next.files[index] = digest(after);
  const files: PlannedFile[] = changed
    ? [
        { path: index, current: digest(before), source: after, status: 'update', edited: false },
        {
          path: lock,
          current: digest(current),
          source: JSON.stringify(next, null, 2) + '\n',
          status: 'update',
          edited: false,
        },
      ]
    : [];
  const plan = {
    module: name,
    app,
    target: report.target,
    action,
    enabled: action === 'enable',
    changed,
    files: files.map(({ path, status }) => ({ path, status })),
    notes: [
      'Restart the API to load the managed module registry. Review custom host routes separately.',
      'Dashboard pages, workers, resources and stored data are unchanged.',
    ],
  };
  const planId = digest(
    JSON.stringify([fs.root, prefix, selection, plan, digest(current), hashes, host, files]),
  );
  return { fs, files, preview: { ...plan, planId } };
}

export async function planModuleActivation(
  root: string,
  name: string,
  action: Action,
  options: Options = {},
) {
  return (await review(root, name, action, options)).preview;
}

export async function applyModuleActivation(
  root: string,
  name: string,
  action: Action,
  planId: string,
  options: Options = {},
) {
  const { fs, files, preview } = await review(root, name, action, options);
  if (preview.planId !== planId)
    throw new Error('Stale module activation plan. Preview changes again.');
  if (files.length) await writePlan(fs, files);
  return preview;
}
