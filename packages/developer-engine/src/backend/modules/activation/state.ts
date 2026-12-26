import { catalog } from '../catalog.js';
import type { ModuleDefinition } from '../definition.js';
import type { State } from '../planner.js';
import { capability } from '../support.js';

export function activeModuleNames(data: State) {
  return Object.keys(data.modules).filter((name) => !data.disabled?.includes(name));
}

export const protectedModules = new Set(['auth', 'roles', 'audit']);

export function validateLifecycle(data: State) {
  const target = data.target ?? 'typescript';
  const seen = new Set<string>();
  for (const key of ['disabled', 'ejected', 'retained'] as const) {
    const names = data[key];
    if (names === undefined) continue;
    if ((key === 'disabled' && target !== 'typescript') || !Array.isArray(names))
      throw new Error('Invalid ' + key + ' in srijika.modules.json.');
    for (const name of names) {
      if (
        seen.has(name) ||
        protectedModules.has(name) ||
        capability(name, target).kind === 'unsupported' ||
        !catalog.some((item) => item.name === name) ||
        Object.hasOwn(data.modules, name) !== (key !== 'retained')
      )
        throw new Error('Invalid ' + key + ' module in srijika.modules.json.');
      seen.add(name);
    }
  }
}

export function checkDependencies(data: State, definitions: readonly ModuleDefinition[] = catalog) {
  for (const name of Object.keys(data.modules)) {
    const item = definitions.find((entry) => entry.name === name);
    if (!item) throw new Error('Unknown installed module in srijika.modules.json.');
    for (const dependency of item.depends) {
      if (!Object.hasOwn(data.modules, dependency))
        throw new Error('Missing dependency ' + dependency + ' for ' + name + '.');
      if (!data.disabled?.includes(name) && data.disabled?.includes(dependency))
        throw new Error('Active module ' + name + ' requires ' + dependency + '.');
    }
  }
}
