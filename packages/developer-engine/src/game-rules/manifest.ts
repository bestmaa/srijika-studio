import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { readLevels } from '../browser/levels.js';
import { checkedJson } from '../extension-validation.js';
import { windowsDeviceName } from '../backend/generation-model.js';

const closed = { additionalProperties: false };
const id = Type.String({ pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$', maxLength: 40 });
const cell = Type.Integer({ minimum: 0, maximum: 1023 });
const side = Type.Integer({ minimum: 2, maximum: 32 });
const asset = Type.String({ minLength: 1, maxLength: 240 });
const entity = Type.Object(
  {
    id,
    kind: Type.Union([Type.Literal('key'), Type.Literal('door'), Type.Literal('hazard')]),
    cell,
    key: Type.Optional(id),
    asset: Type.Optional(asset),
  },
  closed,
);
const mechanic = Type.Union([
  Type.Literal('collect'),
  Type.Literal('keys'),
  Type.Literal('hazards'),
]);
const level = Type.Object(
  {
    id,
    width: side,
    height: side,
    start: cell,
    goal: cell,
    lights: Type.Array(cell, { minItems: 1, maxItems: 12 }),
    walls: Type.Array(cell, { maxItems: 1024 }),
    movement: Type.Literal('orthogonal'),
    mechanics: Type.Array(mechanic, { minItems: 1, maxItems: 3, uniqueItems: true }),
    entities: Type.Array(entity, { maxItems: 64 }),
    objective: Type.Optional(
      Type.Union([Type.Literal('collect-all'), Type.Literal('collect-in-order')]),
    ),
    next: Type.Union([id, Type.Null()]),
    requires: Type.Optional(Type.Array(id, { maxItems: 256, uniqueItems: true })),
    legacyIds: Type.Optional(Type.Array(id, { maxItems: 32, uniqueItems: true })),
    assets: Type.Optional(Type.Array(asset, { maxItems: 64, uniqueItems: true })),
    behavior: Type.Optional(Type.String({ maxLength: 240 })),
  },
  closed,
);
export const gameManifestSchema = Type.Object(
  {
    version: Type.Literal(2),
    levels: Type.Array(level, { minItems: 1, maxItems: 256 }),
  },
  closed,
);

export type GameManifest = Static<typeof gameManifestSchema>;
export type GameLevel = Static<typeof level>;
export type GameEntity = Static<typeof entity>;

function ownedAsset(path: string, owner: string) {
  if (
    !/^assets\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(?:json|png|webp|jpe?g|gif|wav|mp3|ogg|glb|gltf|bin)$/u.test(
      path,
    )
  )
    return false;
  if (path.split('/').some((part) => windowsDeviceName.test(part))) return false;
  return (
    path.startsWith('assets/' + owner + '/') ||
    path.startsWith('assets/shared/') ||
    path.slice(0, path.lastIndexOf('.')) === 'assets/' + owner
  );
}

function layout(item: GameLevel) {
  const { id, width, height, start, goal, walls, lights, entities, mechanics } = item;
  if (windowsDeviceName.test(id)) throw new Error('Use a portable level ID.');
  const tiles = [start, goal, ...walls, ...lights, ...entities.map((e) => e.cell)];
  if (tiles.some((tile) => tile >= width * height) || new Set(tiles).size !== tiles.length)
    throw new Error(
      'Choose distinct in-bounds start, goal, light, wall and entity tiles in ' + id + '.',
    );
  if (!mechanics.includes('collect')) throw new Error('Enable the collect mechanic in ' + id + '.');
  const keys = new Set(entities.filter((e) => e.kind === 'key').map((e) => e.id));
  if (keys.size > 8 || new Set(entities.map((e) => e.id)).size !== entities.length)
    throw new Error('Use unique entity IDs and at most eight keys in ' + id + '.');
  for (const entry of entities) {
    if (!mechanics.includes(entry.kind === 'hazard' ? 'hazards' : 'keys'))
      throw new Error('Enable the mechanic for ' + entry.id + ' in ' + id + '.');
    if (entry.kind === 'door' ? !entry.key || !keys.has(entry.key) : entry.key !== undefined)
      throw new Error(
        'Each door must reference a local key and only doors can require keys in ' + id + '.',
      );
    if (entry.asset && !item.assets?.includes(entry.asset))
      throw new Error('Declare the asset for ' + entry.id + ' in ' + id + '.');
  }
  if (item.assets?.some((path) => !ownedAsset(path, id)))
    throw new Error('Choose local level or shared assets for ' + id + '.');
  if (item.behavior !== undefined) {
    const match =
      /^src\/features\/([a-z][a-z0-9-]{0,39})\/slots\/([a-z][a-z0-9-]{0,39})\/behavior\.m?js$/u.exec(
        item.behavior,
      );
    if (!match || match[2] !== id || windowsDeviceName.test(match[1]!))
      throw new Error('Use a behavior in the slot for ' + id + '.');
  }
}

function progression(levels: GameLevel[]) {
  const names = new Set<string>();
  const byId = new Map<string, GameLevel>();
  for (const item of levels) {
    layout(item);
    for (const name of [item.id, ...(item.legacyIds ?? [])]) {
      if (names.has(name)) throw new Error('Duplicate or conflicting level ID ' + name + '.');
      names.add(name);
    }
    byId.set(item.id, item);
  }
  const order: GameLevel[] = [];
  const seen = new Set<string>();
  let current = levels[0]!;
  while (true) {
    if (seen.has(current.id)) throw new Error('Level cycle at ' + current.id + '.');
    if (current.requires?.some((name) => !seen.has(name)))
      throw new Error('Unlock requirements must name earlier levels in ' + current.id + '.');
    seen.add(current.id);
    order.push(current);
    if (current.next === null) break;
    const next = byId.get(current.next);
    if (!next) throw new Error('Missing next level for ' + current.id + '.');
    current = next;
  }
  if (order.length !== levels.length) throw new Error('Unreachable levels outside the next chain.');
  return order;
}

function copyGameData(input: unknown) {
  let data: unknown;
  try {
    data = checkedJson(input, 256 * 1024 + 1);
  } catch {
    throw new Error('Expected bounded game data up to 256 KiB.');
  }
  return data;
}

export function validateGameLevel(input: unknown): GameLevel {
  const data = copyGameData(input);
  if (!Value.Check(level, data)) {
    const path = Value.Errors(level, data).First()?.path;
    throw new Error('Invalid grid-v2 level at ' + (path || '/') + '.');
  }
  layout(data);
  return data;
}

export function validateGameManifest(input: unknown): GameManifest {
  const data = copyGameData(input);
  if (!Value.Check(gameManifestSchema, data)) {
    const path = Value.Errors(gameManifestSchema, data).First()?.path;
    throw new Error('Invalid grid-v2 manifest at ' + (path || '/') + '.');
  }
  return { version: 2, levels: progression(data.levels) };
}

export function readGameManifest(text: string): GameManifest {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 256 * 1024)
    throw new Error('Game manifest exceeds 256 KiB.');
  if (text.trimStart().startsWith('[')) {
    // Keep grid-v1 parsing and reachability rules intact, including legacy asset paths.
    const levels: GameLevel[] = readLevels(text).map((item) => ({
      id: item.id,
      start: item.start,
      goal: item.goal,
      next: item.next,
      lights: item.lights,
      walls: item.walls,
      ...(item.legacyIds && { legacyIds: item.legacyIds }),
      ...(item.behavior && { behavior: item.behavior }),
      ...(item.assets && { assets: item.assets }),
      width: 5,
      height: 3,
      movement: 'orthogonal',
      mechanics: ['collect'],
      entities: [],
      objective: 'collect-all',
      requires: [],
    }));
    return { version: 2, levels };
  }
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    throw new Error('Expected valid game manifest JSON.');
  }
  const objects: Set<string>[] = [];
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/gu)) {
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1)) as string;
      const keys = objects.at(-1)!;
      if (keys.has(key)) throw new Error('Duplicate game manifest property.');
      keys.add(key);
    }
  }
  return validateGameManifest(input);
}
