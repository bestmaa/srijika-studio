import { SrijikaProjectFileSystem } from '../../project-filesystem.js';
import { databaseDriver, configFile } from '../database.js';
import { serviceWorkspaceAt } from '../workspace.js';
import { choiceFile, workspaceChoice } from '../workspace-choice.js';
import type { BackendTarget } from '../binding-plan.js';
import { hasPythonTarget } from './python-project.js';
import { identityRuntime, nativeBindings, nativeEjectedEntries, nativeSources } from './native.js';
import { moduleMigration } from './preview.js';
import { capability } from './support.js';
import { orderModules, resource, type ModuleDefinition } from './definition.js';
import { describeFile, digest, readCurrent, writePlan, type PlannedFile } from './files.js';
import { common, registry, server } from './runtime.js';
import { checkOwnership } from './lifecycle/ownership.js';
import { activeModuleNames, checkDependencies, validateLifecycle } from './activation/state.js';

export interface AddOptions {
  app?: string;
  ui?: string;
}
export interface State {
  target?: BackendTarget;
  version: 1 | 2;
  modules: Record<string, number>;
  files: Record<string, string>;
  disabled?: string[];
  ejected?: string[];
  retained?: string[];
}

export { activeModuleNames } from './activation/state.js';

export function state(value: string | undefined): State {
  if (value === undefined) return { version: 1, modules: {}, files: {} };
  let parsed: State;
  try {
    parsed = JSON.parse(value.replace(/^\ufeff/u, '')) as State;
  } catch {
    throw new Error('Invalid srijika.modules.json.');
  }
  if (
    (parsed?.version !== 1 && parsed?.version !== 2) ||
    Object.keys(parsed).some(
      (key) =>
        !['version', 'target', 'modules', 'files', 'disabled', 'ejected', 'retained'].includes(key),
    ) ||
    (parsed.target !== undefined &&
      !['typescript', 'python', 'go', 'rust'].includes(parsed.target)) ||
    !parsed.files ||
    !parsed.modules ||
    ![parsed.files, parsed.modules].every((v) => typeof v === 'object' && !Array.isArray(v)) ||
    Object.entries(parsed.modules).some(
      ([key, v]) => !/^[a-z][a-z-]*$/.test(key) || !Number.isSafeInteger(v) || v < 1,
    ) ||
    Object.values(parsed.files).some((h) => typeof h !== 'string' || !/^[a-f0-9]{64}$/.test(h))
  )
    throw new Error('Invalid srijika.modules.json.');
  validateLifecycle(parsed);
  if (parsed.version === 1 && (parsed.disabled || parsed.ejected || parsed.retained))
    throw new Error('Lifecycle state requires srijika.modules.json version 2.');
  checkDependencies(parsed);
  return parsed;
}

export async function moduleTarget(root: string, options: AddOptions) {
  const entry = await serviceWorkspaceAt(root);
  if (entry && !options.app) throw new Error('Select the workspace API explicitly with --app api.');
  const app = options.app ?? 'api';
  const api = entry?.workspace.apps.find((a) => a.id === app && a.kind === 'api');
  if (entry ? !api : app !== 'api') throw new Error('Unknown API app: ' + app);
  const ui = entry?.workspace.apps.find((a) => a.id === options.ui && a.kind !== 'api');
  if (options.ui !== undefined && !ui)
    throw new Error('Choose an existing workspace dashboard with --ui.');
  const fs = await SrijikaProjectFileSystem.open(entry?.root ?? root);
  const prefix = api ? api.root + '/' : '';
  const selection =
    entry?.choice ??
    (!entry && (await fs.isRegularFile(choiceFile))
      ? workspaceChoice(JSON.parse((await fs.readText(choiceFile, 64 * 1024)).source), true)
      : undefined);
  if (selection?.mode === 'architecture-only')
    throw new Error('Modules require a managed or hybrid backend.');
  if (
    !selection &&
    ((await fs.isRegularFile(prefix + 'go.mod')) ||
      (await fs.isRegularFile(prefix + 'Cargo.toml')) ||
      (await hasPythonTarget(fs, prefix)))
  )
    throw new Error('Native modules need an explicit target in ' + choiceFile + '.');
  if (!(await fs.isRegularFile(prefix + configFile)))
    throw new Error('Initialize the API with srijika backend init first.');
  const apiRoot = fs.resolve(prefix || '.');
  if (selection && selection.target !== 'typescript') {
    if (ui) throw new Error('Native modules do not provide --ui pages.');
    if (selection.auth !== 'builtin')
      throw new Error(
        selection.target === 'python'
          ? 'Python modules require --auth builtin.'
          : 'Native modules require --auth builtin and --apps admin.',
      );
    const driver = await databaseDriver(apiRoot);
    if (
      selection.database !== driver &&
      !(selection.database === 'sqlite' && driver === 'postgres')
    )
      throw new Error('Database driver and ' + choiceFile + ' disagree.');
  }
  const dashboards = entry?.workspace.apps.filter((a) => a.kind !== 'api').map((a) => a.root) ?? [];
  return { fs, app, prefix, ui, api: apiRoot, selection, dashboards };
}

export async function planInstall(
  root: string,
  name: string | readonly string[],
  options: AddOptions,
  catalog: readonly ModuleDefinition[],
  upgrade = false,
) {
  const { fs, app, prefix, ui, api, selection, dashboards } = await moduleTarget(root, options);
  const language = selection?.target ?? 'typescript';
  const lock = prefix + 'srijika.modules.json';
  const current = await readCurrent(fs, lock);
  const installed = state(current);
  const requested = typeof name === 'string' ? [name] : name;
  if (!requested.length) throw new Error('Choose at least one module.');
  if (requested.some((item) => installed.ejected?.includes(item)))
    throw new Error('Cannot reinstall an ejected module. Review project ownership first.');
  const modules = orderModules([...Object.keys(installed.modules), ...requested], catalog);
  if (current !== undefined && (installed.target ?? 'typescript') !== language)
    throw new Error('Module lock target does not match the selected backend.');
  if (current !== undefined) checkOwnership(installed, language, prefix, dashboards, 'install');
  const bindings =
    language === 'typescript' ? undefined : await nativeBindings(api, language, modules);
  const identity = language === 'typescript' ? undefined : await identityRuntime(fs, language);
  const files: PlannedFile[] = [];
  const resources: string[] = [];
  const data: State = { ...installed, modules: {}, files: { ...installed.files } };
  if (data.retained) {
    data.retained = data.retained.filter((id) => !modules.some((item) => item.name === id));
    if (!data.retained.length) delete data.retained;
  }
  if (language !== 'typescript') data.target = language;
  const base = 'src/shared/modules/';
  const index = base + 'index.ts';
  if (
    current !== undefined &&
    language === 'typescript' &&
    installed.files[prefix + index] !== digest(registry(activeModuleNames(installed)))
  )
    throw new Error('Stale module registry in srijika.modules.json.');
  const ejectedEntries: string[] = [];
  const pinned = new Set([
    ...(installed.ejected ?? []),
    ...modules
      .filter(
        (item) =>
          !requested.includes(item.name) &&
          installed.modules[item.name] !== undefined &&
          installed.modules[item.name] !== item.version,
      )
      .map(({ name }) => name),
  ]);
  const included = new Set<string>();
  async function add(relative: string, source: string, raw = false) {
    const path = raw ? relative : prefix + relative;
    if (included.has(path)) throw new Error('Duplicate module path: ' + path);
    included.add(path);
    const file = await describeFile(fs, path, source, installed.files[path]);
    if (relative === index && installed.disabled?.length && file.edited) file.status = 'conflict';
    files.push(file);
    data.files[path] = digest(source);
  }
  if (language === 'python' && bindings?.initialize) {
    for (const [path, source] of Object.entries(bindings.initialize)) {
      await add(path, source);
      resources.push(path.split('/')[2]!);
    }
  }
  if (language === 'typescript')
    for (const [file, source] of Object.entries(common)) await add(base + file, source);
  for (const item of modules) {
    if ((installed.modules[item.name] ?? 0) > item.version)
      throw new Error('Install a newer CLI to read ' + item.name);
    if (
      !upgrade &&
      requested.includes(item.name) &&
      installed.modules[item.name] !== undefined &&
      installed.modules[item.name] !== item.version
    )
      throw new Error('Review the installed version with module upgrade ' + item.name + '.');
    if (pinned.has(item.name)) {
      if (
        item.version !== installed.modules[item.name] &&
        modules.some(
          (m) =>
            !pinned.has(m.name) &&
            (requested.includes(m.name) || installed.modules[m.name] !== m.version) &&
            m.depends.includes(item.name),
        )
      )
        throw new Error('Review the pinned dependency before updating: ' + item.name + '.');
      if (installed.ejected?.includes(item.name) && language === 'typescript') {
        const entry = prefix + base + item.name + '/index.ts';
        const source = await readCurrent(fs, entry);
        if (source === undefined || !installed.files[entry])
          throw new Error('Missing ejected module entry point: ' + entry);
        ejectedEntries.push(digest(source));
      } else if (installed.ejected?.includes(item.name) && language !== 'typescript') {
        ejectedEntries.push(
          digest(JSON.stringify(await nativeEjectedEntries(fs, prefix, language, item.name))),
        );
      }
      data.modules[item.name] = installed.modules[item.name]!;
      continue;
    }
    data.modules[item.name] = item.version;
    if (capability(item.name, language).kind === 'builtin') continue;
    for (const [id, fields] of Object.entries(item.resources)) {
      resources.push(id);
      await add('src/features/' + id + '/' + id + '.resource.ts', resource(id, fields));
    }
    if (language === 'typescript')
      for (const [file, source] of Object.entries(item.files))
        await add(base + item.name + '/' + file, source);
    if (item.page && requested.includes(item.name)) {
      for (const dashboard of dashboards) {
        const path = dashboard + '/app/modules/' + item.name + '/page.tsx';
        if (dashboard === ui?.root || (upgrade && installed.files[path]))
          await add(path, item.page, true);
      }
    }
  }
  checkDependencies(data, catalog);
  const names = modules.map((m) => m.name);
  let host: { registration: string | null; entryHash?: string };
  if (language === 'typescript') {
    await add(index, registry(activeModuleNames(data)));
    const entry = prefix + 'srijika.server.ts';
    const existing =
      (await readCurrent(fs, entry)) ?? (await readCurrent(fs, prefix + 'srijika.server.mjs'));
    const register =
      existing !== undefined &&
      !installed.files[entry] &&
      !existing.includes('./src/shared/modules/index.ts');
    if (existing === undefined || installed.files[entry]) await add('srijika.server.ts', server);
    host = {
      registration: register
        ? 'Add modules from ./src/shared/modules/index.ts to the existing server bindings.'
        : null,
      ...(existing !== undefined && { entryHash: digest(existing) }),
    };
  } else
    host = await nativeSources(
      fs,
      prefix,
      language,
      names,
      add,
      installed.files,
      bindings?.providers ?? {},
      [...pinned],
    );
  files.push(
    await describeFile(
      fs,
      lock,
      JSON.stringify(data, null, 2) + '\n',
      current === undefined ? undefined : digest(current),
    ),
  );
  const { migration, history } = await moduleMigration(api, language, files, prefix, resources);
  const plan = {
    module: requested.join(','),
    target: language,
    bindings: bindings?.providers ?? {},
    app,
    modules: names,
    versions: data.modules,
    files,
    migration,
    registration: host.registration,
  };
  return {
    ...plan,
    planId: digest(
      JSON.stringify([
        fs.root,
        plan,
        current === undefined ? null : digest(current),
        host.entryHash,
        history,
        selection,
        bindings,
        identity,
        ejectedEntries,
      ]),
    ),
  };
}

export async function install(
  root: string,
  name: string | readonly string[],
  planId: string,
  options: AddOptions,
  catalog: readonly ModuleDefinition[],
) {
  const { fs } = await moduleTarget(root, options);
  const plan = await planInstall(root, name, options, catalog);
  if (plan.planId !== planId) throw new Error('Stale module plan. Preview changes again.');
  await writePlan(fs, plan.files);
  return plan;
}
