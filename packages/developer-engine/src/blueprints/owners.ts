import { windowsDeviceName } from '../backend/generation-model.js';
import { SRIJIKA_IGNORED_PROJECT_DIRECTORIES } from '../project-filesystem.js';

export function validateIds(names: string[]) {
  for (const name of names) {
    if (
      name.length > 40 ||
      !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(name) ||
      windowsDeviceName.test(name) ||
      SRIJIKA_IGNORED_PROJECT_DIRECTORIES.has(name) ||
      ['constructor', 'prototype'].includes(name)
    )
      throw new Error('Use portable, nonreserved kebab-case IDs up to 40 characters.');
  }
}

export function ownerPlan(
  primary: string,
  input: string[] | undefined,
  requested: Record<string, string[]> = {},
) {
  const owners = (input ?? [primary]).sort();
  validateIds(owners);
  if (!owners.includes(primary)) throw new Error('Include the required ' + primary + ' owner.');
  for (const id of Object.keys(requested))
    if (!owners.includes(id)) throw new Error('Unknown owner in blueprint dependencies.');
  const dependencies = Object.fromEntries(owners.map((id) => [id, (requested[id] ?? []).sort()]));
  const pending = new Set<string>();
  const ordered = new Set<string>();
  function visit(id: string) {
    if (!owners.includes(id)) throw new Error('Unknown owner dependency.');
    if (pending.has(id)) throw new Error('Blueprint owner dependency cycle at ' + id + '.');
    if (ordered.has(id)) return;
    pending.add(id);
    for (const dependency of dependencies[id]!) visit(dependency);
    pending.delete(id);
    ordered.add(id);
  }
  for (const id of owners) visit(id);
  return { owners, dependencies, ownerOrder: [...ordered] };
}
