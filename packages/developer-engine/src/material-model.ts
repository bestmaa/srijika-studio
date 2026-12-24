import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { sceneInput } from './scene-model.js';
export const materialFile = 'srijika.materials.json';
const strict = { additionalProperties: false };
const id = Type.String({ pattern: '^[a-z][a-z0-9_-]{0,63}$' });
const name = Type.String({ pattern: '^[A-Za-z_][A-Za-z0-9_]{0,63}$' });
const type = Type.Union([
  Type.Literal('float'),
  Type.Literal('int'),
  Type.Literal('bool'),
  Type.Literal('vec2'),
  Type.Literal('vec3'),
  Type.Literal('vec4'),
  Type.Literal('mat3'),
  Type.Literal('mat4'),
  Type.Literal('texture2d'),
  Type.Literal('textureCube'),
]);
const bytes = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const dimension = Type.Integer({ minimum: 1, maximum: 16384 });
const variant = Type.Object(
  {
    id,
    inputs: Type.Array(
      Type.Object({ name, type, optional: Type.Optional(Type.Boolean()) }, strict),
      { maxItems: 64 },
    ),
    extensions: Type.Optional(
      Type.Array(Type.Object({ id: name, required: Type.Boolean() }, strict), { maxItems: 16 }),
    ),
  },
  strict,
);
export const materialSchema = Type.Object(
  {
    version: Type.Literal(1),
    scene: id,
    shaders: Type.Array(
      Type.Object(
        {
          id,
          language: id,
          sourceSha256: Type.Optional(Type.String({ pattern: '^[a-f0-9]{64}$' })),
          variants: Type.Array(variant, { minItems: 1, maxItems: 16 }),
        },
        strict,
      ),
      { maxItems: 128 },
    ),
    materials: Type.Array(
      Type.Object(
        {
          id,
          shader: id,
          variant: id,
          inputs: Type.Array(Type.Object({ name, type, texture: Type.Optional(id) }, strict), {
            maxItems: 64,
          }),
        },
        strict,
      ),
      { maxItems: 1024 },
    ),
    textures: Type.Optional(
      Type.Array(
        Type.Object(
          { id, format: Type.Literal('rgba8'), width: dimension, height: dimension },
          strict,
        ),
        { maxItems: 1024 },
      ),
    ),
    maxAssetBytes: Type.Optional(bytes),
    maxTotalBytes: Type.Optional(bytes),
  },
  strict,
);
export type MaterialSettings = Static<typeof materialSchema>;
export interface ShaderValidator {
  language: string;
  version: string;
  extensions?: readonly string[];
  validate(
    input: { shader: string; source: string; variant: Static<typeof variant> },
    signal: AbortSignal,
  ): Promise<{ valid: boolean; line?: number }>;
}
export interface MaterialOptions {
  validator?: ShaderValidator;
  suggestions?: boolean;
}
export interface MaterialDiagnostic {
  code: string;
  severity: 'error' | 'unavailable' | 'info';
  file: string;
  line: number;
  id: string;
  input?: string;
  expected?: number | string;
  actual?: number | string;
}
function distinct(items: string[]) {
  if (items.length !== new Set(items).size)
    throw new Error('Duplicate material metadata identifier.');
}
export function materialInput(source: string) {
  const { data, at } = sceneInput(source, materialFile);
  if (!Value.Check(materialSchema, data))
    throw new Error('Invalid local material metadata. Check the version 1 material schema.');
  distinct(data.materials.map((m) => m.id));
  distinct(data.shaders.map((m) => m.id));
  distinct((data.textures ?? []).map((t) => t.id));
  let count = 0;
  for (const shader of data.shaders) {
    distinct(shader.variants.map((v) => v.id));
    for (const v of shader.variants) {
      if (++count > 256) throw new Error('Too many shader variants.');
      distinct(v.inputs.map((i) => i.name));
      distinct((v.extensions ?? []).map((e) => e.id));
    }
  }
  for (const row of data.materials) distinct(row.inputs.map((i) => i.name));
  return { settings: data, at };
}
