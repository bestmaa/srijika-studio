import ts from 'typescript';
import type { BrowserEdge, Issue } from './graph.js';

export interface Level {
  id: string;
  start: number;
  goal: number;
  lights: number[];
  walls: number[];
  next: string | null;
  behavior?: string;
  assets?: string[];
  legacyIds?: string[];
}

const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(id);

function validTile(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 15;
}

function validateLayout(level: Level) {
  const { start, goal, walls, lights } = level;
  if (!Array.isArray(walls) || !Array.isArray(lights) || !lights.length) {
    throw new Error('Expected walls and at least one light in ' + level.id);
  }
  const cells = [start, goal, ...lights, ...walls];
  if (!cells.every(validTile) || new Set(cells).size !== cells.length) {
    throw new Error('Use distinct tiles 0 to 14 in ' + level.id);
  }
  const reachable = new Set([start]);
  for (const cell of reachable) {
    for (const step of [-1, 1, -5, 5]) {
      const to = cell + step;
      if (validTile(to) && Math.abs((to % 5) - (cell % 5)) <= 1 && !walls.includes(to))
        reachable.add(to);
    }
  }
  if (![goal, ...lights].every((cell) => reachable.has(cell))) {
    throw new Error('Unreachable light or exit in ' + level.id);
  }
}

function readLocations(source: string) {
  const file = ts.parseJsonText('levels.json', source);
  const statement = file.statements[0];
  const positions = new Map<string, number>();
  if (
    !statement ||
    !ts.isExpressionStatement(statement) ||
    !ts.isArrayLiteralExpression(statement.expression)
  )
    return positions;
  for (const item of statement.expression.elements) {
    if (!ts.isObjectLiteralExpression(item)) continue;
    const names = new Set<string>();
    for (const field of item.properties) {
      if (!ts.isPropertyAssignment(field) || !ts.isStringLiteral(field.name)) continue;
      const key = field.name.text;
      if (names.has(key))
        throw new Error(
          'Duplicate level key ' +
            key +
            ' on line ' +
            (file.getLineAndCharacterOfPosition(field.getStart(file)).line + 1),
        );
      names.add(key);
      if (key === 'id' && ts.isStringLiteral(field.initializer))
        positions.set(
          field.initializer.text,
          file.getLineAndCharacterOfPosition(field.getStart(file)).line + 1,
        );
    }
  }
  return positions;
}

function validateReferences(level: Level, aliases: Set<string>) {
  if (level.legacyIds !== undefined) {
    if (!Array.isArray(level.legacyIds))
      throw new Error('Expected legacyIds in ' + level.id + ' to be an array.');
    for (const id of level.legacyIds) {
      if (!validId(id) || aliases.has(id))
        throw new Error('Invalid or duplicate legacy level ID in ' + level.id);
      aliases.add(id);
    }
  }
  if (level.assets !== undefined) {
    if (
      !Array.isArray(level.assets) ||
      new Set(level.assets).size !== level.assets.length ||
      level.assets.some(
        (path) =>
          typeof path !== 'string' ||
          !/^assets\/(?:[\w-]+\/)*[\w-][\w.-]*$/.test(path) ||
          /\.[cm]?[jt]sx?$/i.test(path),
      )
    ) {
      throw new Error('Use unique local assets under assets/ for ' + level.id);
    }
  }
  if (level.behavior !== undefined) {
    if (
      typeof level.behavior !== 'string' ||
      !/^src\/features\/[a-z][a-z0-9-]*\/slots\/[a-z][a-z0-9-]*\/behavior\.m?js$/.test(
        level.behavior,
      ) ||
      level.behavior.split('/')[4] !== level.id
    ) {
      throw new Error('Use a behavior module in the slot for ' + level.id);
    }
  }
}

export function levelEdges(
  source: string,
  manifest: string,
  files: Map<string, string>,
  edges: BrowserEdge[],
  issues: Issue[],
) {
  const rows = readLocations(source);
  const levels = parseLevels(source, rows);
  const at = (id: string) => rows.get(id) ?? 1;
  for (const level of levels) {
    edges.push({ from: manifest, to: 'level:' + level.id, kind: 'level', line: at(level.id) });
  }
  for (const level of levels) {
    const from = 'level:' + level.id;
    const line = at(level.id);
    if (level.next) edges.push({ from, to: 'level:' + level.next, kind: 'next', line });
    for (const path of [...(level.assets ?? []), ...(level.behavior ? [level.behavior] : [])]) {
      const to = 'public/' + path;
      edges.push({ from, to, kind: path === level.behavior ? 'behavior' : 'asset', line });
      if (files.has(to) && path.endsWith('.json')) {
        try {
          JSON.parse(files.get(to)!);
        } catch {
          issues.push({ file: to, line: 1, message: 'Invalid JSON asset for ' + level.id });
        }
      } else if (!files.has(to))
        issues.push({
          file: manifest,
          line,
          message: 'Missing dependency for ' + level.id + ': ' + to,
        });
    }
    for (const suffix of ['.test.js', '.test.mjs']) {
      const test = 'tests/' + level.id + suffix;
      if (files.has(test)) edges.push({ from: test, to: from, kind: 'test', line: 1 });
    }
  }
}

export function readLevels(source: string) {
  return parseLevels(source, readLocations(source));
}
function parseLevels(source: string, locations: Map<string, number>): Level[] {
  const data: unknown = JSON.parse(source);
  if (!Array.isArray(data) || !data.length) throw new Error('Expected at least one level.');
  const levels = data as Level[];
  const byId = new Map<string, Level>();
  const aliases = new Set<string>();
  for (const level of levels) {
    if (!validId(level?.id) || byId.has(level.id))
      throw new Error('Invalid or duplicate level ID.');
    byId.set(level.id, level);
  }
  for (const level of levels) {
    validateLayout(level);
    validateReferences(level, aliases);
  }
  for (const id of aliases)
    if (byId.has(id)) throw new Error('Legacy level ID conflicts with ' + id);
  const order: Level[] = [];
  const visited = new Set<string>();
  let current = levels[0];
  while (current) {
    if (visited.has(current.id)) throw new Error('Level cycle at ' + current.id);
    visited.add(current.id);
    order.push(current);
    if (current.next === null) break;
    if (!validId(current.next) || !byId.has(current.next))
      throw new Error(
        'Missing next level for ' + current.id + ' on line ' + (locations.get(current.id) ?? 1),
      );
    current = byId.get(current.next);
  }
  const unreachable = [...byId.keys()].filter((id) => !visited.has(id));
  if (unreachable.length) throw new Error('Unreachable levels: ' + unreachable.join(', '));
  return order;
}

export function appendLevel(source: string, id: string) {
  const levels = readLevels(source);
  const last = levels.at(-1);
  if (!last || !validId(id) || levels.some((level) => level.id === id)) {
    throw new Error('Use a unique lowercase level ID beginning with a letter.');
  }
  last.next = id;
  levels.push({ id, start: 0, goal: 14, walls: [2, 6, 8], lights: [5, 4], next: null });
  const next = JSON.stringify(levels, null, 2) + '\n';
  readLevels(next);
  return next;
}
