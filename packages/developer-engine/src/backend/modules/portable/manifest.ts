import { Type, type Static, type TProperties } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import semver from 'semver';
import { checkedJson, version } from '../../../extension-validation.js';
import { ownershipConflicts } from './ownership.js';

function closed<T extends TProperties>(fields: T) {
  return Type.Object(fields, { additionalProperties: false });
}

export const moduleName = Type.String({
  pattern: '^(@[a-z][a-z0-9_-]{0,63}/)?[a-z][a-z0-9_-]{0,63}$',
});
export const binding = Type.Union([
  Type.Literal('builtin'),
  Type.Literal('files'),
  Type.Literal('delivery'),
  Type.Literal('cache'),
  Type.Literal('queue'),
]);
const target = Type.Union([
  Type.Literal('typescript'),
  Type.Literal('go'),
  Type.Literal('rust'),
  Type.Literal('python'),
]);
const pin = { name: moduleName, version: Type.String({ maxLength: 96 }) };
const list = { maxItems: 512, uniqueItems: true };
const manifest = closed({
  schemaVersion: Type.Literal(1),
  ...pin,
  targets: Type.Array(closed({ target, requires: Type.Array(binding, list) }), {
    minItems: 1,
    maxItems: 4,
  }),
  dependencies: Type.Array(closed(pin), { maxItems: 512 }),
  files: Type.Array(
    closed({
      path: Type.String({ maxLength: 512 }),
      sha256: Type.String({ pattern: '^[a-f0-9]{64}$' }),
    }),
    { maxItems: 512 },
  ),
  permissions: Type.Array(
    Type.String({ pattern: '^[a-z][a-z0-9_-]*([.][a-z][a-z0-9_-]*)*$', maxLength: 128 }),
    list,
  ),
  resources: Type.Array(Type.String({ pattern: '^[a-z][a-z0-9_]{0,62}$' }), list),
  setup: Type.Array(Type.String({ maxLength: 512 }), list),
});

export type PortableModuleManifest = Static<typeof manifest>;

export function validSegment(part: string) {
  return (
    /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$/.test(part) &&
    !part.endsWith('.') &&
    !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])([.]|$)/i.test(part) &&
    part.toLowerCase() !== 'node_modules'
  );
}

export function parsePortableModule(input: unknown): PortableModuleManifest {
  let data: unknown;
  try {
    data = checkedJson(input, 1024 * 1024);
  } catch {
    throw new Error('Expected a portable module manifest containing up to 1 MiB of plain JSON.');
  }
  if (!Value.Check(manifest, data)) {
    const error = Value.Errors(manifest, data).First();
    throw new Error(
      'Invalid portable module manifest at ' + (error?.path || '/') + ': ' + error?.message,
    );
  }
  if (new Set(data.targets.map((item) => item.target)).size !== data.targets.length)
    throw new Error('Duplicate module target.');
  const names = new Set<string>();
  for (const item of [data, ...data.dependencies]) {
    if (!version(item.version) || !semver.valid(item.version))
      throw new Error('Expected an exact semantic version for ' + item.name + '.');
    if (names.has(item.name)) throw new Error('Duplicate or self dependency on ' + item.name + '.');
    names.add(item.name);
  }
  for (const { path } of data.files)
    if (!path.split('/').every(validSegment)) throw new Error('Invalid module file path.');
  for (const text of data.setup)
    if (!text.trim() || /[\p{Cc}\u2028-\u202e\u2066-\u2069]/u.test(text))
      throw new Error('Expected one line of plain text per setup requirement.');
  const [conflict] = ownershipConflicts([data]);
  if (conflict) throw new Error(conflict);
  return data;
}
