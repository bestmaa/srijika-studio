import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { windowsDeviceName } from '../backend/generation-model.js';
import { checkedJson } from '../extension-validation.js';

const side = Type.Integer({ minimum: 2, maximum: 32 });
const cell = Type.Integer({ minimum: 0, maximum: 1023 });
const cells = Type.Array(cell, { maxItems: 1024 });
const constraints = Type.Object(
  {
    start: Type.Optional(cell),
    goal: Type.Optional(cell),
    lights: Type.Optional(Type.Array(cell, { minItems: 1, maxItems: 12 })),
    walls: Type.Optional(cells),
    floor: Type.Optional(cells),
    maxAttempts: Type.Optional(Type.Integer({ minimum: 1, maximum: 128 })),
  },
  { additionalProperties: false },
);

const schema = Type.Object(
  {
    seed: Type.String({ minLength: 1, maxLength: 128 }),
    prefix: Type.String({ pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$', maxLength: 40 }),
    width: side,
    height: side,
    count: Type.Integer({ minimum: 1, maximum: 256 }),
    difficulty: Type.Union([Type.Literal('easy'), Type.Literal('normal'), Type.Literal('hard')]),
    constraints: Type.Optional(constraints),
  },
  { additionalProperties: false },
);

export type GameGenerationOptions = Static<typeof schema>;

const presets = {
  easy: { lights: 1, wallChance: 0.1 },
  normal: { lights: 2, wallChance: 0.23 },
  hard: { lights: 3, wallChance: 0.4 },
};

export function prepare(input: unknown) {
  const options = checkedJson(input, 32 * 1024);
  if (!Value.Check(schema, options)) {
    const path = Value.Errors(schema, options).First()?.path;
    throw new Error('Invalid generation option at ' + (path || '/') + '.');
  }
  const { seed, width, height, count, difficulty, prefix, constraints: pins = {} } = options;
  if (!seed.trim() || /[\p{Cc}]/u.test(seed))
    throw new Error('Use a nonempty seed without control characters.');
  if (windowsDeviceName.test(prefix) || (count > 1 && (prefix + '-' + count).length > 40))
    throw new Error('Use a portable prefix with room for the level number.');
  const { walls = [], floor = [], lights = [], start, goal, maxAttempts = 32 } = pins;
  const fixed = [...walls, ...floor, ...lights];
  if (start !== undefined) fixed.push(start);
  if (goal !== undefined) fixed.push(goal);
  const taken = new Set(fixed);
  const area = width * height;
  if (fixed.length !== taken.size || fixed.some((cell) => cell >= area))
    throw new Error('Tile constraints must be distinct and inside the board.');
  const preset = presets[difficulty];
  const lightCount = lights.length || preset.lights;
  if (area - walls.length - floor.length < lightCount + 2)
    throw new Error('Not enough free tiles for the start, goal and lights.');
  const free = Array.from({ length: area }, (_, cell) => cell).filter((cell) => !taken.has(cell));
  return {
    ...options,
    walls,
    floor,
    lights,
    start,
    goal,
    maxAttempts,
    free,
    lightCount,
    wallChance: preset.wallChance,
  };
}

export type GenerationPlan = ReturnType<typeof prepare>;
