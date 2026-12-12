export interface Level {
  id: string;
  start: number;
  goal: number;
  lights: number[];
  walls: number[];
  next: string | null;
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

export function readLevels(source: string): Level[] {
  const data: unknown = JSON.parse(source);
  if (!Array.isArray(data) || !data.length) throw new Error('Expected at least one level.');
  const levels = data as Level[];
  const byId = new Map<string, Level>();
  for (const level of levels) {
    if (!validId(level?.id) || byId.has(level.id))
      throw new Error('Invalid or duplicate level ID.');
    validateLayout(level);
    byId.set(level.id, level);
  }
  const order: Level[] = [];
  const visited = new Set<string>();
  let current = levels[0];
  while (current) {
    if (visited.has(current.id)) throw new Error('Level cycle at ' + current.id);
    visited.add(current.id);
    order.push(current);
    if (current.next === null) break;
    if (!validId(current.next) || !byId.has(current.next))
      throw new Error('Missing next level for ' + current.id);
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
