import type { BackendTarget } from '../../binding-plan.js';
import { identityTables } from '../../workspace-starter.js';
import { catalog } from '../catalog.js';
import { orderModules, resource, type ModuleDefinition } from '../definition.js';
import { digest } from '../files.js';
import { activeModuleNames } from '../activation/state.js';
import type { State } from '../planner.js';
import { nativeIndex } from '../native.js';
import { common, registry, server } from '../runtime.js';
import { capability, templates } from '../support.js';

export function inventory(
  data: State,
  target: BackendTarget,
  definitions: readonly ModuleDefinition[] = catalog,
) {
  const items = orderModules(Object.keys(data.modules), definitions).filter(({ name }) =>
    Object.hasOwn(data.modules, name),
  );
  const enabled = new Set(activeModuleNames(data));
  return items.map((item) => {
    const { name, depends } = item;
    const version = data.modules[name]!;
    if (version > item.version || capability(name, target).kind === 'unsupported')
      throw new Error(
        'Missing or incompatible module version for ' + name + '. Review the module lock.',
      );
    if (enabled.has(name) && depends.some((dep) => !enabled.has(dep)))
      throw new Error('Inactive prerequisite of ' + name + '.');
    return {
      name,
      version,
      enabled: enabled.has(name),
      ejected: !!data.ejected?.includes(name),
      dependencies: [...depends],
      consumers: items
        .filter((m) => m.depends.includes(name))
        .map((m) => m.name)
        .sort(),
    };
  });
}

export function resourceFiles(item: ModuleDefinition) {
  return Object.entries(item.resources).map(([id, fields]) => ({
    path: 'src/features/' + id + '/' + id + '.resource.ts',
    source: resource(id, fields),
  }));
}

export function checkOwnership(
  data: State,
  target: BackendTarget,
  prefix: string,
  dashboards: string[],
  mode: 'inspect' | 'install' = 'inspect',
  definitions: readonly ModuleDefinition[] = catalog,
) {
  const paths = new Set<string>();
  const base = prefix + 'src/shared/modules/';
  const track = (path: string, source?: string, optional = false) => {
    if ((optional || mode === 'install') && !Object.hasOwn(data.files, path)) return;
    if (
      !Object.hasOwn(data.files, path) ||
      (mode === 'inspect' && source !== undefined && data.files[path] !== digest(source))
    )
      throw new Error('Missing or stale module lock entry for ' + path + '.');
    paths.add(path);
  };
  const names = Object.keys(data.modules);
  if (!names.length) throw new Error('Empty module lock. Review srijika.modules.json.');
  let nativeCount = 0;
  for (const item of definitions) {
    const installed = names.includes(item.name);
    if (!installed && !data.retained?.includes(item.name)) continue;
    if (capability(item.name, target).kind === 'builtin') continue;
    const older = installed && data.modules[item.name]! < item.version;
    for (const { path, source } of resourceFiles(item))
      track(prefix + path, older ? undefined : source, older);
    if (!installed) continue;
    if (target === 'typescript') {
      for (const [file, source] of Object.entries(item.files))
        track(base + item.name + '/' + file, older ? undefined : source, older);
      if (item.page)
        for (const root of dashboards)
          track(
            root + '/app/modules/' + item.name + '/page.tsx',
            older ? undefined : item.page,
            true,
          );
    } else {
      nativeCount++;
      const dir = item.name.replaceAll('-', '_');
      for (const [file, source] of Object.entries(templates[target][item.name] ?? {}))
        track(base + dir + '/' + file, older ? undefined : source, older);
    }
  }
  if (target === 'typescript') {
    for (const [file, source] of Object.entries(common)) track(base + file, source);
    track(base + 'index.ts', registry(activeModuleNames(data)));
    track(prefix + 'srijika.server.ts', server, true);
  } else if (
    target === 'rust' &&
    (nativeCount || (data.retained?.length && Object.hasOwn(data.files, base + nativeIndex.rust)))
  ) {
    track(base + nativeIndex.rust);
    for (const name of ['src/lib.rs', 'src/shared/mod.rs']) track(prefix + name, undefined, true);
  } else if (target === 'python') {
    for (const [path, source] of Object.entries(identityTables()))
      track(prefix + path, source, true);
    if (
      nativeCount ||
      (data.retained?.length && Object.hasOwn(data.files, base + nativeIndex.python))
    ) {
      track(base + '_access.py');
      track(base + nativeIndex.python);
      track(base + 'providers.py', undefined, true);
    }
  }
  if (paths.size !== Object.keys(data.files).length)
    throw new Error('Unexpected path in srijika.modules.json.');
}
