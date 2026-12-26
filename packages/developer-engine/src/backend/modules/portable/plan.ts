import { Value } from '@sinclair/typebox/value';
import type { BackendTarget } from '../../binding-plan.js';
import { binding, moduleName, type PortableModuleManifest } from './manifest.js';
import { ownershipConflicts } from './ownership.js';

export interface PortableModulePlan {
  target: BackendTarget;
  ok: boolean;
  modules: string[];
  diagnostics: string[];
}

export function planPortableModules(
  manifests: readonly PortableModuleManifest[],
  roots: readonly string[],
  target: BackendTarget,
  bindings: readonly string[] = [],
): PortableModulePlan {
  const problems = new Set<string>();
  const selected = new Map<string, PortableModuleManifest>();
  function result(): PortableModulePlan {
    const ok = !problems.size;
    return {
      target,
      ok,
      modules: ok ? [...selected.keys()] : [],
      diagnostics: [...problems].sort(),
    };
  }
  if (manifests.length > 512) problems.add('Supply at most 512 module manifests.');
  if (!roots.length || roots.some((name) => !Value.Check(moduleName, name)))
    problems.add('Choose one or more valid module names.');
  if (bindings.some((name) => !Value.Check(binding, name)))
    problems.add('Choose bindings from builtin, files, delivery, cache and queue.');
  if (problems.size) return result();

  const catalog = new Map<string, PortableModuleManifest>();
  for (const item of manifests) {
    if (catalog.has(item.name)) problems.add('Duplicate module identity: ' + item.name + '.');
    catalog.set(item.name, item);
  }
  if (problems.size) return result();

  const active = new Set<string>();
  const pins = new Map<string, string>();
  const available = new Set(bindings);
  function visit(name: string) {
    if (selected.has(name)) return;
    if (active.has(name)) {
      const path = [...active];
      problems.add(
        'Module dependency cycle: ' + [...path.slice(path.indexOf(name)), name].join(' -> ') + '.',
      );
      return;
    }
    const item = catalog.get(name);
    if (!item) {
      problems.add('Missing module: ' + name + '.');
      return;
    }
    active.add(name);
    const dependencies = [...item.dependencies].sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const pin of dependencies) {
      const prior = pins.get(pin.name);
      if (prior && prior !== pin.version)
        problems.add(
          'Conflicting pins for ' + pin.name + ': ' + prior + ' and ' + pin.version + '.',
        );
      pins.set(pin.name, pin.version);
      const found = catalog.get(pin.name);
      if (found?.version !== pin.version) {
        problems.add(
          name +
            ' requires ' +
            pin.name +
            '@' +
            pin.version +
            (found ? ', found ' + found.version : ', missing') +
            '.',
        );
        continue;
      }
      visit(pin.name);
    }
    active.delete(name);
    const support = item.targets.find((entry) => entry.target === target);
    if (!support) problems.add(name + ' does not support ' + target + '.');
    else
      for (const key of support.requires)
        if (!available.has(key))
          problems.add(name + ' requires the ' + key + ' binding on ' + target + '.');
    selected.set(name, item);
  }

  for (const root of [...new Set(roots)].sort()) visit(root);
  for (const conflict of ownershipConflicts([...selected.values()])) problems.add(conflict);
  return result();
}
