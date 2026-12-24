import { Type, type Static } from '@sinclair/typebox';
import { jsonSpans } from './backend/impact-locations.js';
import { sourceAt, type ImpactLocation } from './backend/impact.js';

const strict = { additionalProperties: false };
const id = Type.String({ pattern: '^[a-z][a-z0-9_-]{0,63}$' });
const kind = Type.Union(
  ['component', 'level', 'mesh', 'material', 'shader', 'texture'].map((k) =>
    Type.Literal(k as SceneAssetKind),
  ),
);
const path = Type.String({
  maxLength: 512,
  pattern: '^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*(/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)*$',
});
const ref = Type.Object({ kind, id }, strict);
const shared = {
  id,
  owner: Type.Optional(path),
  runtime: Type.Optional(Type.Boolean()),
  refs: Type.Optional(Type.Array(ref, { maxItems: 64 })),
};
export const sceneSchema = Type.Object(
  {
    version: Type.Literal(1),
    id,
    entities: Type.Array(Type.Object({ ...shared, parent: Type.Optional(id) }, strict), {
      maxItems: 1024,
    }),
    assets: Type.Array(Type.Object({ ...shared, kind, file: Type.Optional(path) }, strict), {
      maxItems: 1024,
    }),
    gltf: Type.Optional(path),
  },
  { ...strict, title: 'Srijika local scene version 1' },
);

export type SceneAssetKind = 'component' | 'level' | 'mesh' | 'material' | 'shader' | 'texture';
export type SceneRef = Static<typeof ref>;
export type SceneEntity = Static<typeof sceneSchema>['entities'][number] & { refs: SceneRef[] };
export type SceneAsset = Static<typeof sceneSchema>['assets'][number] & { refs: SceneRef[] };
export interface SceneIssue {
  code: string;
  id: string;
  file: string;
  line: number;
  target?: string;
}
export interface SceneProfile {
  version: 1;
  id: string;
  revision: string;
  entities: SceneEntity[];
  assets: SceneAsset[];
  issues: SceneIssue[];
}

export const keyOf = (ref: SceneRef) => ref.kind + '/' + ref.id;
export function sceneInput(source: string, file: string) {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    throw new Error('Invalid scene JSON.');
  }
  let count = 0;
  function check(value: unknown, depth: number) {
    if (++count > 65536 || depth > 16) throw new Error('Scene JSON exceeds structural limits.');
    if (value && typeof value === 'object')
      for (const item of Object.values(value)) check(item, depth + 1);
  }
  check(data, 0);
  const lookup = jsonSpans(file, source);
  return { data, at: (...parts: (string | number)[]) => lookup(parts) ?? sourceAt(file) };
}
export function sceneDraft(id: string, location: ImpactLocation) {
  const profile: SceneProfile = {
    version: 1,
    id,
    revision: '',
    entities: [],
    assets: [],
    issues: [],
  };
  const locations = new Map([['root', location]]);
  function issue(code: string, id: string, target?: string, source?: ImpactLocation) {
    if (profile.issues.length >= 4096) throw new Error('Scene exceeds the issue limit.');
    const { file, line } = source ?? locations.get(id) ?? location;
    profile.issues.push({ code, id, file, line, ...(target && { target }) });
  }
  let links = 0;
  function add(item: SceneEntity | SceneAsset, at: ImpactLocation) {
    const key = 'kind' in item ? keyOf(item) : 'entity/' + item.id;
    if (locations.has(key)) throw new Error('Duplicate scene identifier.');
    locations.set(key, at);
    if ('kind' in item) profile.assets.push(item);
    else profile.entities.push(item);
    links += item.refs.length;
    if (
      profile.assets.length > 1024 ||
      profile.entities.length > 1024 ||
      item.refs.length > 64 ||
      links > 4096
    )
      throw new Error('Scene profile exceeds dependency limits.');
  }
  return { profile, locations, add, issue };
}
export type SceneDraft = ReturnType<typeof sceneDraft>;
