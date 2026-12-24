import { sourceAt, type ImpactPart, type ImpactLocation } from './backend/impact.js';
import type { SrijikaProjectFileSystem } from './project-filesystem.js';
import { keyOf } from './scene-model.js';
import { readScene, sceneFile } from './scene.js';

export async function sceneImpact(
  fs: SrijikaProjectFileSystem,
  part: ImpactPart,
  hashes: string[],
) {
  if (!(await fs.isRegularFile(sceneFile))) return;
  const { profile, locations, gltf } = await readScene(fs);
  hashes.push(sceneFile + ':' + profile.revision);
  const root = 'scene/' + profile.id;
  const qualified = (key: string) => (key === 'root' ? root : root + '/' + key);
  const missing = new Set(
    profile.issues.filter((issue) => issue.code === 'missing-file').map((issue) => issue.target),
  );
  const files = new Map(
    part.nodes.filter((n) => n.id.startsWith('file/')).map((n) => [n.location.file, n.id]),
  );
  function fileId(file: string) {
    const existing = files.get(file);
    if (existing) return existing;
    const id = 'file/' + file;
    files.set(file, id);
    part.nodes.push({ id, kind: 'asset', label: file, location: sourceAt(file) });
    return id;
  }
  function edge(from: string, to: string, reason: string, location: ImpactLocation) {
    part.edges.push({ from, to, reason, location, provenance: 'reviewed' });
  }
  const origin = locations.get('root')!;
  part.nodes.push({ id: root, kind: 'level', label: profile.id, location: origin });
  edge(root, fileId(sceneFile), 'Declared in scene manifest', origin);
  if (gltf) edge(root, fileId(gltf), 'Loads local glTF metadata', origin);
  for (const item of [...profile.entities, ...profile.assets]) {
    const type = 'kind' in item ? item.kind : 'entity';
    const id = qualified(type + '/' + item.id);
    const location = locations.get(type + '/' + item.id)!;
    const kind =
      type === 'level'
        ? 'level'
        : type === 'entity' || type === 'component'
          ? 'component'
          : 'asset';
    part.nodes.push({ id, kind, label: type + ' ' + item.id, location });
    if ('parent' in item && item.parent) {
      const parent = 'entity/' + item.parent;
      if (locations.has(parent)) edge(qualified(parent), id, 'Contains child entity', location);
    } else if (type === 'entity') edge(root, id, 'Contains root entity', location);
    if (item.owner && !missing.has(item.owner))
      edge(fileId(item.owner), id, 'Owns scene declaration', location);
    if ('file' in item && item.file && !missing.has(item.file))
      edge(id, fileId(item.file), 'Uses local asset', location);
    for (const ref of item.refs)
      if (locations.has(keyOf(ref))) edge(id, qualified(keyOf(ref)), 'Uses ' + ref.kind, location);
  }
  profile.issues.forEach((issue, i) => {
    const id = 'uncertain/' + root + '/' + i;
    const location = locations.get(issue.id) ?? origin;
    const label = 'Scene ' + issue.code + (issue.target ? ' ' + issue.target : '');
    part.nodes.push({ id, kind: 'uncertain', label, location });
    edge(qualified(issue.id), id, label, location);
  });
}
