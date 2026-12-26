import type { PortableModuleManifest } from './manifest.js';

export function ownershipConflicts(
  modules: readonly Pick<PortableModuleManifest, 'name' | 'files' | 'resources'>[],
) {
  const files = new Map<string, string>();
  const directories = new Map<string, string>();
  const resources = new Map<string, string>();
  const conflicts: string[] = [];
  for (const { name, files: owned, resources: ids } of modules) {
    for (const { path } of owned) {
      const key = path.toLowerCase();
      for (let i = path.indexOf('/'); i !== -1; i = path.indexOf('/', i + 1)) {
        const parent = path.slice(0, i);
        const prior = directories.get(key.slice(0, i));
        if (prior && prior !== parent) {
          conflicts.push('Directory conflict between ' + prior + ' and ' + parent + '.');
          break;
        }
        directories.set(key.slice(0, i), parent);
      }
      const owner = files.get(key);
      if (owner)
        conflicts.push('File conflict at ' + key + ' between ' + owner + ' and ' + name + '.');
      else files.set(key, name);
    }
    for (const id of ids) {
      const owner = resources.get(id);
      if (owner)
        conflicts.push('Resource conflict at ' + id + ' between ' + owner + ' and ' + name + '.');
      else resources.set(id, name);
    }
  }
  // Check after collecting every file so that directories cannot hide a later file claim.
  for (const [path, name] of files) {
    for (let i = path.indexOf('/'); i !== -1; i = path.indexOf('/', i + 1)) {
      const parent = path.slice(0, i);
      const owner = files.get(parent);
      if (owner)
        conflicts.push(
          name + ' needs a directory at ' + parent + ', a file owned by ' + owner + '.',
        );
    }
  }
  return conflicts;
}
