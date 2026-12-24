import { posix } from 'node:path';
import type { SceneDraft, SceneRef, sceneInput } from './scene-model.js';

function object(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid glTF object.');
  return value as Record<string, unknown>;
}
function list(value: unknown): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 1024)
    throw new Error('Invalid or oversized glTF array.');
  return value;
}
function name(row: Record<string, unknown>) {
  const id = row['name'];
  if (typeof id !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(id))
    throw new Error('Use stable glTF names.');
  return id;
}
function lookup<T>(rows: T[], index: unknown): T | undefined {
  return typeof index === 'number' && Number.isSafeInteger(index) ? rows[index] : undefined;
}

export function addGltf(
  draft: SceneDraft,
  file: string,
  { data, at }: ReturnType<typeof sceneInput>,
) {
  const doc = object(data);
  if (
    object(doc['asset'])['version'] !== '2.0' ||
    list(doc['scenes']).length > 1 ||
    (doc['scene'] !== undefined && doc['scene'] !== 0)
  )
    throw new Error('Use glTF 2.0 JSON with one scene.');
  const { add, issue } = draft;
  function problem(code: string, key: string, location: ReturnType<typeof at>) {
    issue(code, key, undefined, location);
  }
  function uri(value: unknown) {
    if (
      typeof value !== 'string' ||
      !value.split('/').every((part) => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part))
    )
      throw new Error('Only simple glTF paths within the model folder are supported.');
    return posix.join(posix.dirname(file), value);
  }
  const images = list(doc['images']).map((value) => {
    const path = object(value)['uri'];
    return path === undefined ? undefined : uri(path);
  });
  for (const raw of list(doc['buffers'])) {
    const buffer = object(raw);
    if (buffer['uri'] !== undefined) uri(buffer['uri']);
  }
  if (
    ['extensionsUsed', 'extensionsRequired', 'animations', 'skins', 'buffers', 'cameras'].some(
      (key) => list(doc[key]).length,
    )
  )
    problem('unsupported-gltf', 'root', at('asset'));
  const textures = list(doc['textures']).map((value, i) => {
    const row = object(value),
      id = name(row);
    const path = lookup(images, row['source']);
    add({ kind: 'texture', id, refs: [], ...(path && { file: path }) }, at('textures', i, 'name'));
    if (!path) issue('missing-image', 'texture/' + id);
    return { kind: 'texture', id } as const;
  });
  const materials = list(doc['materials']).map((value, i) => {
    const row = object(value),
      id = name(row);
    const pbr = object(row['pbrMetallicRoughness'] ?? {});
    const refs: SceneRef[] = [];
    for (const property of [
      pbr['baseColorTexture'],
      pbr['metallicRoughnessTexture'],
      row['normalTexture'],
      row['occlusionTexture'],
      row['emissiveTexture'],
    ]) {
      if (property === undefined) continue;
      const texture = lookup(textures, object(property)['index']);
      if (!texture) problem('missing-texture', 'material/' + id, at('materials', i));
      else if (!refs.includes(texture)) refs.push(texture);
    }
    add({ kind: 'material', id, refs }, at('materials', i, 'name'));
    return { kind: 'material', id } as const;
  });
  const meshes = list(doc['meshes']).map((value, i) => {
    const row = object(value),
      id = name(row);
    const refs: SceneRef[] = [];
    const primitives = list(row['primitives']);
    if (primitives.length > 64) throw new Error('Too many mesh primitives.');
    for (const primitive of primitives) {
      const index = object(primitive)['material'];
      if (index === undefined) continue;
      const material = lookup(materials, index);
      if (!material) problem('missing-material', 'mesh/' + id, at('meshes', i));
      else if (!refs.includes(material)) refs.push(material);
    }
    add({ kind: 'mesh', id, refs }, at('meshes', i, 'name'));
    return { kind: 'mesh', id } as const;
  });
  const nodes = list(doc['nodes']).map(object);
  const parents = new Map<string, string>();
  for (const [i, node] of nodes.entries())
    for (const index of list(node['children'])) {
      const child = lookup(nodes, index);
      if (!child) problem('missing-child', 'entity/' + name(node), at('nodes', i));
      else {
        const id = name(child);
        if (parents.has(id)) throw new Error('Ambiguous glTF parent.');
        parents.set(id, name(node));
      }
    }
  nodes.forEach((node, i) => {
    const id = name(node),
      parent = parents.get(id),
      mesh = lookup(meshes, node['mesh']);
    add({ id, refs: mesh ? [mesh] : [], ...(parent && { parent }) }, at('nodes', i, 'name'));
    if (node['mesh'] !== undefined && !mesh) issue('missing-mesh', 'entity/' + id);
  });
  const scene = list(doc['scenes'])[0];
  if (scene !== undefined) {
    const roots = new Set<string>();
    for (const index of list(object(scene)['nodes'])) {
      const node = lookup(nodes, index);
      if (!node || parents.has(name(node)) || roots.has(name(node)))
        problem('invalid-root', 'root', at('scenes', 0));
      else roots.add(name(node));
    }
    if (nodes.some((node) => !parents.has(name(node)) && !roots.has(name(node))))
      problem('unlisted-root', 'root', at('scenes', 0));
  }
}
