import { createHash } from 'node:crypto';
import { Value } from '@sinclair/typebox/value';
import { SrijikaProjectFileSystem } from './project-filesystem.js';
import { disclosurePolicy } from './disclosure.js';
import { digest } from './backend/impact.js';
import { sceneDraft, sceneInput, keyOf, sceneSchema, type SceneProfile } from './scene-model.js';
import { addGltf } from './scene-gltf.js';
export {
  sceneSchema,
  type SceneAsset,
  type SceneAssetKind,
  type SceneRef,
  type SceneEntity,
  type SceneIssue,
  type SceneProfile,
} from './scene-model.js';

export const sceneFile = 'srijika.scene.json';
export async function readScene(fs: SrijikaProjectFileSystem) {
  const policy = await disclosurePolicy(fs.root);
  const hashes = new Map<string, string>();
  const checkText = (value: string) => {
    if (!policy.allowsText(value)) throw new Error('Scene withheld by disclosure policy.');
  };
  function safe(file: string) {
    if (
      file.length > 512 ||
      !policy.allowsPath(file) ||
      !file
        .split('/')
        .every(
          (part) =>
            /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part) &&
            !part.endsWith('.') &&
            part !== 'node_modules',
        )
    )
      throw new Error('Unsafe or withheld scene path.');
  }
  let remaining = 64 * 1024 * 1024;
  async function read(file: string, limit: number) {
    safe(file);
    if ((await fs.inspectRegularFile(file)).nlink !== 1)
      throw new Error('Scene files must not be linked.');
    if (remaining < 1) throw new Error('Scene exceeds byte budget.');
    const { data, size } = await fs.readBytes(file, Math.min(limit, remaining));
    remaining -= size;
    hashes.set(file, createHash('sha256').update(data).digest('hex'));
    return data;
  }
  async function json(file: string) {
    const data = await read(file, 1024 * 1024);
    return sceneInput(new TextDecoder('utf-8', { fatal: true }).decode(data), file);
  }
  const { data, at } = await json(sceneFile);
  if (!Value.Check(sceneSchema, data))
    throw new Error('Invalid local scene. Use scene schema to inspect version 1.');
  checkText(data.id);
  const draft = sceneDraft(data.id, at('id'));
  const { profile, add, issue, locations } = draft;
  data.entities.forEach((entity, i) =>
    add({ ...entity, refs: entity.refs ?? [] }, at('entities', i, 'id')),
  );
  data.assets.forEach((asset, i) =>
    add({ ...asset, refs: asset.refs ?? [] }, at('assets', i, 'id')),
  );
  if (data.gltf) {
    if (!data.gltf.endsWith('.gltf')) throw new Error('Choose a local .gltf file.');
    addGltf(draft, data.gltf, await json(data.gltf));
  }
  const links = new Map<string, string[]>();
  for (const item of [...profile.entities, ...profile.assets]) {
    const key = 'kind' in item ? keyOf(item) : 'entity/' + item.id;
    checkText(item.id);
    if (item.runtime) issue('runtime', key);
    for (const file of [item.owner, 'file' in item ? item.file : undefined]) {
      if (!file || hashes.has(file)) continue;
      safe(file);
      if (await fs.isRegularFile(file)) await read(file, 16 * 1024 * 1024);
      else issue('missing-file', key, file);
    }
    const refs = item.refs.map(keyOf);
    if ('parent' in item && item.parent) refs.push('entity/' + item.parent);
    links.set(key, refs);
    for (const target of refs) {
      checkText(target.split('/')[1]!);
      if (!locations.has(target)) issue('missing-reference', key, target);
    }
  }
  const open = new Set<string>(),
    seen = new Set<string>();
  function walk(key: string) {
    if (seen.has(key)) return;
    open.add(key);
    for (const target of links.get(key) ?? []) {
      if (open.has(target)) issue('cycle', key, target);
      else walk(target);
    }
    open.delete(key);
    seen.add(key);
  }
  for (const key of links.keys()) walk(key);
  profile.revision = digest(JSON.stringify([policy.revision, [...hashes], profile.issues]));
  return { profile, locations, gltf: data.gltf };
}

export async function loadScene(root: string): Promise<SceneProfile> {
  return (await readScene(await SrijikaProjectFileSystem.open(root))).profile;
}
