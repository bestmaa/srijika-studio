import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { windowsDeviceName } from '../backend/generation-model.js';
import { checkedJson } from '../extension-validation.js';
import { gameManifestSchema, validateGameManifest } from '../game-rules/index.js';

const closed = { additionalProperties: false };
const id = Type.String({ pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$', maxLength: 40 });
const asset = Type.String({ minLength: 1, maxLength: 240 });
const common = {
  version: Type.Literal(1),
  id,
  revision: Type.Integer({ minimum: 1, maximum: 65535 }),
};
const entity = Type.Object({ id, owner: id, asset: Type.Optional(asset) }, closed);
const represented = {
  ...common,
  assets: Type.Array(asset, { maxItems: 32, uniqueItems: true }),
  entities: Type.Array(entity, { minItems: 1, maxItems: 16 }),
};
const single = { ...represented, player: id };
const lane = Type.Integer({ minimum: 0, maximum: 7 });
const size = Type.Integer({ minimum: 2, maximum: 100 });
const coordinate = Type.Integer({ minimum: 0, maximum: 99 });
const point = Type.Tuple([coordinate, coordinate, coordinate]);

export const gameProfileSchema = Type.Union([
  Type.Object(
    {
      ...common,
      genre: Type.Literal('puzzle'),
      level: gameManifestSchema.properties.levels.items,
    },
    closed,
  ),
  Type.Object(
    {
      ...single,
      genre: Type.Literal('platformer'),
      heights: Type.Array(coordinate, { minItems: 2, maxItems: 64 }),
      jump: Type.Integer({ minimum: 1, maximum: 16 }),
    },
    closed,
  ),
  Type.Object(
    {
      ...single,
      genre: Type.Literal('racing'),
      lanes: Type.Integer({ minimum: 2, maximum: 8 }),
      startLane: lane,
      checkpoints: Type.Array(lane, { minItems: 2, maxItems: 64 }),
      laps: Type.Integer({ minimum: 1, maximum: 8 }),
    },
    closed,
  ),
  Type.Object(
    {
      ...represented,
      genre: Type.Literal('strategy'),
      turns: Type.Array(id, { minItems: 2, maxItems: 16, uniqueItems: true }),
      actions: Type.Integer({ minimum: 1, maximum: 8 }),
    },
    closed,
  ),
  Type.Object(
    {
      ...single,
      genre: Type.Literal('3d'),
      bounds: Type.Tuple([size, size, size]),
      start: point,
      goal: point,
      camera: Type.Object(
        {
          near: Type.Number({ minimum: 0.01, maximum: 100 }),
          far: Type.Number({ minimum: 1, maximum: 10000 }),
          fov: Type.Number({ minimum: 10, maximum: 150 }),
        },
        closed,
      ),
    },
    closed,
  ),
]);

export type GameProfile = Static<typeof gameProfileSchema>;
export type GameGenre = GameProfile['genre'];

function checkOwnership(profile: Exclude<GameProfile, { genre: 'puzzle' }>) {
  const names = new Set<string>();
  for (const path of profile.assets) {
    const parts = path.split('/');
    if (
      !/^assets\/(?:[a-z0-9-]+\/)+[a-z0-9_-]+\.(?:png|webp|json|glb|wav)$/u.test(path) ||
      (parts[1] !== profile.id && parts[1] !== 'shared') ||
      parts.some((part) => windowsDeviceName.test(part))
    )
      throw new Error('Choose an owned or shared asset path.');
  }
  for (const item of profile.entities) {
    if (item.owner !== profile.id || names.has(item.id))
      throw new Error('Choose unique entity IDs owned by this profile.');
    if (item.asset && !profile.assets.includes(item.asset))
      throw new Error('Declare each entity asset.');
    names.add(item.id);
  }
  if (profile.genre === 'strategy') {
    if (names.size !== profile.turns.length || profile.turns.some((name) => !names.has(name)))
      throw new Error('List every strategy entity once in turn order.');
  } else if (!names.has(profile.player))
    throw new Error('Choose a player from the local entities.');
}

export function validateGameProfile(input: unknown): GameProfile {
  const value = checkedJson(input, 65536);
  if (!Value.Check(gameProfileSchema, value) || windowsDeviceName.test(value.id))
    throw new Error('Expected a version 1 game profile for a supported genre.');
  if (value.genre === 'puzzle') {
    if (value.level.id !== value.id) throw new Error('Use the puzzle ID for its level.');
    validateGameManifest({ version: 2, levels: [value.level] });
    return value;
  }
  checkOwnership(value);
  switch (value.genre) {
    case 'platformer':
      if (value.heights.some((h, i) => i > 0 && h - value.heights[i - 1]! > value.jump))
        throw new Error('Platform rise exceeds the jump limit.');
      break;
    case 'racing':
      if ([value.startLane, ...value.checkpoints].some((n) => n >= value.lanes))
        throw new Error('Choose checkpoint lanes inside the track.');
      break;
    case '3d':
      if (
        value.camera.near >= value.camera.far ||
        value.bounds.some((limit, i) => value.start[i]! >= limit || value.goal[i]! >= limit) ||
        value.start.every((n, i) => n === value.goal[i])
      )
        throw new Error('Check the camera planes and distinct positions inside the 3D world.');
      break;
  }
  return value;
}
