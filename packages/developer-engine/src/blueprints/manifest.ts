import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import semver from 'semver';
import { checkedJson, version } from '../extension-validation.js';
import { binding, moduleName } from '../backend/modules/portable/manifest.js';
import { productProfiles, type ProductProfile } from '../product-rules/profiles.js';

const closed = { additionalProperties: false };
const product = Type.Union([
  Type.Literal('restaurant'),
  Type.Literal('commerce'),
  Type.Literal('crm'),
  Type.Literal('saas'),
  Type.Literal('game'),
  Type.Literal('custom'),
]);
const target = Type.Union([
  Type.Literal('typescript'),
  Type.Literal('go'),
  Type.Literal('rust'),
  Type.Literal('python'),
]);
const reference = Type.Object(
  {
    schemaVersion: Type.Literal(1),
    blueprint: product,
    target,
    bindings: Type.Array(binding, { maxItems: 5, uniqueItems: true }),
    modules: Type.Array(
      Type.Object({ name: moduleName, version: Type.String({ maxLength: 96 }) }, closed),
      { minItems: 1, maxItems: 64 },
    ),
  },
  closed,
);

const ids = Type.Array(Type.String({ minLength: 1, maxLength: 64 }), {
  maxItems: 32,
  uniqueItems: true,
});
const manifest = Type.Object(
  {
    version: Type.Literal(1),
    id: product,
    target: Type.Optional(target),
    apps: Type.Optional(ids),
    modules: Type.Optional(ids),
    owners: Type.Optional(ids),
    dependencies: Type.Optional(Type.Record(Type.String(), ids, { maxProperties: 32 })),
    profile: Type.Optional(
      Type.Union([...Object.keys(productProfiles), 'custom'].map((name) => Type.Literal(name))),
    ),
    engine: Type.Optional(
      Type.Union([Type.Literal('vanilla'), Type.Literal('phaser'), Type.Literal('three')]),
    ),
    libraries: Type.Optional(
      Type.Array(Type.String({ maxLength: 256 }), { maxItems: 32, uniqueItems: true }),
    ),
    reference: Type.Optional(reference),
  },
  closed,
);

export type BlueprintReference = Static<typeof reference>;
export type ProductBlueprintInput = Omit<Static<typeof manifest>, 'profile'> & {
  profile?: ProductProfile;
};
export type ProductBlueprint = Required<Omit<ProductBlueprintInput, 'reference'>> & {
  reference?: BlueprintReference;
};
export type ProductBlueprintId = ProductBlueprint['id'];

function data(input: unknown) {
  try {
    return checkedJson(input, 64 * 1024);
  } catch {
    throw new Error('Expected a plain JSON blueprint up to 64 KiB.');
  }
}

export function parseBlueprintReference(input: unknown): BlueprintReference {
  const value = data(input);
  if (!Value.Check(reference, value))
    throw new Error(
      'Expected a version 1 blueprint reference with pinned modules and known bindings.',
    );
  const names = new Set<string>();
  for (const pin of value.modules) {
    if (!version(pin.version) || !semver.valid(pin.version))
      throw new Error('Pin each reference module to an exact semantic version.');
    if (names.has(pin.name)) throw new Error('Duplicate blueprint module reference.');
    names.add(pin.name);
  }
  return {
    schemaVersion: 1,
    blueprint: value.blueprint,
    target: value.target,
    bindings: value.bindings.sort(),
    modules: value.modules
      .map(({ name, version }) => ({ name, version }))
      .sort((a, b) => (a.name < b.name ? -1 : 1)),
  };
}

export function blueprintInput(input: unknown): ProductBlueprintInput {
  const value = data(input);
  if (!Value.Check(manifest, value)) {
    const path = Value.Errors(manifest, value).First()?.path;
    const field = path && /^\/[A-Za-z0-9/-]{1,64}$/u.test(path) ? path.slice(1) : 'manifest';
    throw new Error(
      'Invalid blueprint ' + field + '. Choose a version 1 manifest with supported fields.',
    );
  }
  return value as ProductBlueprintInput;
}
