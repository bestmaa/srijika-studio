import { SrijikaProjectFileSystem } from '../../project-filesystem.js';
import { databaseDriver, configFile } from '../database.js';
import { readMigrations } from '../migrations.js';
import { compileBackend, inspectBackend } from '../compiler.js';
import { serviceWorkspaceAt } from '../workspace.js';
import { databaseSchema, planDatabase } from '../postgres-plan.js';
import { planSqlite } from '../sqlite-plan.js';
import { orderModules, resource, type ModuleDefinition } from './definition.js';
import { describeFile, digest, readCurrent, writePlan, type PlannedFile } from './files.js';
import { common, registry, server } from './runtime.js';

export interface AddOptions {
  app?: string;
  ui?: string;
}
interface State {
  version: 1;
  modules: Record<string, number>;
  files: Record<string, string>;
}
function state(value: string | undefined): State {
  if (value === undefined) return { version: 1, modules: {}, files: {} };
  const parsed = JSON.parse(value) as State;
  if (
    parsed?.version !== 1 ||
    !parsed.files ||
    !parsed.modules ||
    ![parsed.files, parsed.modules].every((v) => typeof v === 'object' && !Array.isArray(v)) ||
    Object.entries(parsed.modules).some(
      ([key, v]) => !/^[a-z][a-z-]*$/.test(key) || !Number.isSafeInteger(v) || v < 1,
    ) ||
    Object.values(parsed.files).some((h) => typeof h !== 'string' || !/^[a-f0-9]{64}$/.test(h))
  )
    throw new Error('Invalid srijika.modules.json.');
  return parsed;
}

async function target(root: string, options: AddOptions) {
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
  if (!(await fs.isRegularFile(prefix + configFile)))
    throw new Error('Initialize the API with srijika backend init first.');
  return { fs, app, prefix, ui, api: fs.resolve(prefix || '.') };
}

export async function planInstall(
  root: string,
  name: string,
  options: AddOptions,
  catalog: readonly ModuleDefinition[],
) {
  const { fs, app, prefix, ui, api } = await target(root, options);
  const lock = prefix + 'srijika.modules.json';
  const current = await readCurrent(fs, lock);
  const installed = state(current);
  const modules = orderModules([...Object.keys(installed.modules), name], catalog);
  const files: PlannedFile[] = [];
  const resources: string[] = [];
  const data: State = { version: 1, modules: {}, files: { ...installed.files } };
  const included = new Set<string>();
  async function add(relative: string, source: string, raw = false) {
    const path = raw ? relative : prefix + relative;
    if (included.has(path)) throw new Error('Duplicate module path: ' + path);
    included.add(path);
    const file = await describeFile(fs, path, source, installed.files[path]);
    files.push(file);
    data.files[path] = digest(source);
  }
  const base = 'src/shared/modules/';
  for (const [file, source] of Object.entries(common)) await add(base + file, source);
  for (const item of modules) {
    if ((installed.modules[item.name] ?? 0) > item.version)
      throw new Error('Install a newer CLI to read ' + item.name);
    data.modules[item.name] = item.version;
    for (const [id, fields] of Object.entries(item.resources)) {
      resources.push(id);
      await add('src/features/' + id + '/' + id + '.resource.ts', resource(id, fields));
    }
    for (const [file, source] of Object.entries(item.files))
      await add(base + item.name + '/' + file, source);
    if (ui && item.page && item.name === name)
      await add(ui.root + '/app/modules/' + item.name + '/page.tsx', item.page, true);
  }
  const names = modules.map((m) => m.name);
  await add(base + 'index.ts', registry(names));
  const entry = prefix + 'srijika.server.ts';
  const existing =
    (await readCurrent(fs, entry)) ?? (await readCurrent(fs, prefix + 'srijika.server.mjs'));
  const register =
    existing !== undefined &&
    !installed.files[entry] &&
    !existing.includes('./src/shared/modules/index.ts');
  if (existing === undefined || installed.files[entry]) await add('srijika.server.ts', server);
  files.push(
    await describeFile(
      fs,
      lock,
      JSON.stringify(data, null, 2) + '\n',
      current === undefined ? undefined : digest(current),
    ),
  );
  const driver = await databaseDriver(api);
  const migrations = await readMigrations(api);
  const before = migrations.at(-1)?.schema ?? {};
  const compiled = await inspectBackend(api);
  if (!compiled.model)
    throw new Error(
      'Resolve backend diagnostics before installing modules: ' + compiled.diagnostics[0]?.message,
    );
  const additions = compileBackend(
    files
      .filter((f) => f.path.startsWith(prefix + 'src/') && f.path.endsWith('.ts'))
      .map((f) => ({ path: f.path.slice(prefix.length), source: f.source })),
  );
  if (!additions.model)
    throw new Error('Invalid module sources: ' + JSON.stringify(additions.diagnostics[0]));
  const combined = { ...databaseSchema(additions.model), ...databaseSchema(compiled.model) };
  const next = Object.fromEntries(
    Object.keys(combined)
      .sort()
      .map((id) => [id, combined[id]!]),
  );
  for (const f of additions.model.resources) {
    if (files.find((file) => file.path === prefix + f.file)?.status === 'update')
      next[f.id] = databaseSchema(additions.model)[f.id]!;
  }
  const { sql, warnings } = planDatabase(before, next);
  const migration = {
    command: 'srijika backend setup ' + (prefix.slice(0, -1) || '.'),
    resources,
    driver,
    sql: driver === 'sqlite' ? planSqlite(before, next) : sql,
    warnings,
  };
  const plan = {
    module: name,
    app,
    modules: names,
    versions: data.modules,
    files,
    migration,
    registration: register
      ? 'Add modules from ./src/shared/modules/index.ts to the existing server bindings.'
      : null,
  };
  return {
    ...plan,
    planId: digest(
      JSON.stringify([
        fs.root,
        plan,
        current === undefined ? null : digest(current),
        existing === undefined ? null : digest(existing),
        migrations.map((m) => [m.id, m.checksum, m.sqlite?.checksum]),
      ]),
    ),
  };
}

export async function install(
  root: string,
  name: string,
  planId: string,
  options: AddOptions,
  catalog: readonly ModuleDefinition[],
) {
  const { fs } = await target(root, options);
  const plan = await planInstall(root, name, options, catalog);
  if (plan.planId !== planId) throw new Error('Stale module plan. Preview changes again.');
  await writePlan(fs, plan.files);
  return plan;
}
