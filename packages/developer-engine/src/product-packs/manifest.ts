import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import semver from 'semver';
import { digest } from '../backend/modules/files.js';
import { moduleName } from '../backend/modules/portable/manifest.js';
import { parseBlueprintReference, type BlueprintReference } from '../blueprints/manifest.js';
import { checkedJson, version } from '../extension-validation.js';

const closed = { additionalProperties: false };
const pin = { name: moduleName, version: Type.String({ maxLength: 96 }) };
const modulePin = Type.Object(
  { ...pin, digest: Type.String({ pattern: '^[a-f0-9]{64}$' }) },
  closed,
);
const pack = Type.Object(
  {
    schemaVersion: Type.Literal(1),
    ...pin,
    modules: Type.Array(modulePin, { minItems: 1, maxItems: 128 }),
    blueprint: Type.Optional(Type.Unknown()),
  },
  closed,
);

export type ProductPackManifest = Omit<Static<typeof pack>, 'blueprint'> & {
  blueprint?: BlueprintReference;
};
export const manifestLimit = 128 * 1024;

export function parseProductPack(input: unknown): ProductPackManifest {
  let data: unknown;
  try {
    data = checkedJson(input, manifestLimit + 1);
  } catch {
    throw new Error('Use plain pack JSON up to 128 KiB.');
  }
  if (!Value.Check(pack, data))
    throw new Error(
      'Invalid version 1 product pack. Include 1 to 128 modules with exact versions and digests.',
    );
  const { name, version: release } = data;
  const modules = data.modules
    .map(({ name, version, digest }) => ({ name, version, digest }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const byName = new Map(modules.map((module) => [module.name, module]));
  if (modules.length !== byName.size) throw new Error('Duplicate product pack module name.');
  for (const item of [data, ...modules])
    if (!version(item.version) || !semver.valid(item.version))
      throw new Error('Use exact semantic versions in product packs.');
  const blueprint =
    data.blueprint === undefined ? undefined : parseBlueprintReference(data.blueprint);
  for (const direct of blueprint?.modules ?? [])
    if (byName.get(direct.name)?.version !== direct.version)
      throw new Error('Missing or incompatible direct blueprint pin for ' + direct.name + '.');
  return { schemaVersion: 1, name, version: release, modules, ...(blueprint && { blueprint }) };
}

export function productPackDigest(input: unknown) {
  return digest(JSON.stringify(parseProductPack(input)));
}

export function parseProductPackJson(text: string) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > manifestLimit)
    throw new Error('Expected pack JSON up to 128 KiB.');
  return parseProductPack(parseUniqueJson(text));
}

export function parseUniqueJson(text: string) {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Expected valid pack JSON.');
  }
  // JSON.parse discards duplicate keys. Decode escaped names before comparing each object.
  const objects: Set<string>[] = [];
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/gu)) {
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1)) as string;
      const names = objects.at(-1)!;
      if (names.has(key)) throw new Error('Duplicate product pack property.');
      names.add(key);
    }
  }
  return data;
}
