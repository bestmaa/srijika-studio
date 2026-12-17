import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { catalog } from './modules/catalog.js';
import { jsonLocations } from './impact-locations.js';
import type { ImpactPart } from './impact.js';
import type { BackendModel } from './model.js';

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export async function moduleImpact(
  fs: SrijikaProjectFileSystem,
  prefix: string,
  model: BackendModel,
  part: ImpactPart,
  hashes: string[],
) {
  const lock = prefix + 'srijika.modules.json';
  if (!(await fs.isRegularFile(lock))) return;
  const at = await jsonLocations(fs, lock, hashes, 1024 * 1024);
  const modules = record(record(JSON.parse(at.source))['modules']);
  const active = catalog.filter((m) => Object.hasOwn(modules, m.name));
  const files = part.nodes.filter((n) => n.id.startsWith('file/'));
  const providers = prefix + 'srijika.module-providers.json';
  const where = (await fs.isRegularFile(providers))
    ? await jsonLocations(fs, providers, hashes)
    : undefined;
  const bindings = where ? record(JSON.parse(where.source)) : {};
  for (const item of active) {
    const id = 'module/' + item.name;
    const location = at('modules', item.name);
    part.nodes.push({ id, kind: 'shared', label: item.name, location });
    for (const dependency of active.filter((d) => item.depends.includes(d.name)))
      part.edges.push({
        from: id,
        to: 'module/' + dependency.name,
        reason: 'Requires module',
        location,
      });
    for (const resource of model.resources.filter((r) => Object.hasOwn(item.resources, r.id))) {
      part.edges.push({ from: id, to: resource.id, reason: 'Uses private table', location });
      for (const field of Object.keys(resource.fields)) {
        const key = resource.id + '/field/' + field;
        const loc = model.locations[key]!;
        part.edges.push({
          from: id,
          to: key,
          reason: 'Uses module column',
          location: { ...loc, file: prefix + loc.file },
        });
      }
    }
    const base = prefix + 'src/shared/modules/';
    for (const file of files) {
      const path = file.location.file;
      if (
        path.startsWith(base + item.name + '/') ||
        path.startsWith(base + item.name.replace('-', '_') + '/')
      ) {
        part.edges.push({
          from: file.id,
          to: id,
          reason: 'Uses module contract',
          location: file.location,
        });
        part.edges.push({
          from: id,
          to: file.id,
          reason: 'Implemented by module source',
          location: file.location,
        });
      }
    }
    const key =
      item.name === 'file-upload'
        ? 'files'
        : item.name === 'notifications'
          ? 'delivery'
          : undefined;
    if (!key || !model.bindings || model.bindings.target === 'typescript') continue;
    const source = record(bindings[key])['file'];
    const bound =
      typeof source === 'string' && files.find((f) => f.location.file === prefix + source);
    const point = where?.(key, 'file') ?? location;
    const to = bound ? bound.id : 'uncertain/provider/' + key;
    if (!bound)
      part.nodes.push({
        id: to,
        kind: 'uncertain',
        label: 'Unresolved ' + key + ' provider',
        location: point,
      });
    part.edges.push({ from: id, to, reason: 'Requires ' + key + ' provider', location: point });
  }
}
