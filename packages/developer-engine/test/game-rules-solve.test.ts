import { expect, it } from 'vitest';
import {
  isGameWon,
  replayGame,
  solveGameLevel,
  solveGameManifest,
  type GameLevel,
} from '../src/game-rules/index.js';

const puzzle: GameLevel = {
  id: 'lake',
  width: 3,
  height: 2,
  start: 0,
  goal: 5,
  lights: [2],
  walls: [],
  movement: 'orthogonal',
  mechanics: ['collect'],
  entities: [],
  next: null,
};

// Independent exhaustive traversal of a six-tile board, using explicit edges and light bits.
function shortest(lights: number[], walls: number[], ordered: boolean) {
  const adjacent = [
    [1, 3],
    [0, 2, 4],
    [1, 5],
    [0, 4],
    [1, 3, 5],
    [2, 4],
  ];
  const queue = [{ cell: 0, collected: 0, distance: 0 }];
  const visited = new Set<number>();
  for (const { cell, collected, distance } of queue) {
    if (cell === 5 && collected === (1 << lights.length) - 1) return distance;
    const key = 16 * cell + collected;
    if (visited.has(key)) continue;
    visited.add(key);
    for (const to of adjacent[cell]!) {
      if (walls.includes(to)) continue;
      const index = lights.indexOf(to);
      const earned = index >= 0 && (!ordered || 1 << index === collected + 1);
      queue.push({
        cell: to,
        collected: earned ? collected | (1 << index) : collected,
        distance: distance + 1,
      });
    }
  }
  return null;
}

it('matches an exhaustive reference for every floor, wall and light assignment on a 3 by 2 board', () => {
  for (let tiles = 0; tiles < 81; tiles++) {
    const lights: number[] = [],
      walls: number[] = [];
    for (let cell = 1, code = tiles; cell <= 4; cell++, code = Math.floor(code / 3)) {
      if (code % 3 === 1) lights.unshift(cell);
      if (code % 3 === 2) walls.push(cell);
    }
    if (!lights.length) continue;
    for (const ordered of [false, true]) {
      const board: GameLevel = {
        ...puzzle,
        lights,
        walls,
        objective: ordered ? 'collect-in-order' : 'collect-all',
      };
      const length = shortest(lights, walls, ordered);
      for (const algorithm of ['bfs', 'astar'] as const) {
        const result = solveGameLevel(board, { algorithm });
        expect(result.status).toBe(length === null ? 'unreachable' : 'solved');
        expect(result.difficulty?.steps ?? null).toBe(length);
        if (result.ok) expect(isGameWon(board, replayGame(board, result.moves))).toBe(true);
      }
    }
  }
});

it.each(['bfs', 'astar'] as const)(
  'replays persistent keys, hazards and ordered objectives with %s',
  (algorithm) => {
    const level: GameLevel = {
      ...puzzle,
      width: 5,
      height: 2,
      goal: 4,
      lights: [3, 2],
      objective: 'collect-in-order',
      mechanics: ['collect', 'keys', 'hazards'],
      entities: [
        { kind: 'key', id: 'key', cell: 5 },
        { kind: 'door', id: 'gate', cell: 1, key: 'key' },
        { kind: 'hazard', id: 'fire', cell: 6 },
      ],
    };
    const report = solveGameLevel(level, { algorithm });
    expect(report).toMatchObject({
      ok: true,
      status: 'solved',
      difficulty: { steps: 8, turns: 4, detour: 4 },
    });
    expect(report.expanded).toBeGreaterThan(0);
    expect(report.queued).toBeGreaterThanOrEqual(report.visited);
    expect(replayGame(level, report.moves)).toEqual({
      cell: 4,
      keys: ['key'],
      lights: [],
      moves: 8,
    });
  },
);

it('distinguishes a blocked start, trapped light, and a key behind its own door', () => {
  expect(() => solveGameLevel({ ...puzzle, walls: [0] })).toThrow(/distinct/);
  expect(solveGameLevel({ ...puzzle, walls: [1, 3] })).toMatchObject({
    status: 'unreachable',
    unreachableLights: [2],
    unreachableGoal: true,
    difficulty: null,
  });
  const trap: GameLevel = { ...puzzle, width: 4, height: 2, goal: 4, lights: [3], walls: [2, 7] };
  expect(solveGameLevel(trap)).toMatchObject({
    status: 'unreachable',
    unreachableLights: [3],
    unreachableGoal: false,
  });
  const lock: GameLevel = {
    ...puzzle,
    width: 4,
    height: 2,
    goal: 4,
    lights: [1],
    walls: [6, 7],
    mechanics: ['collect', 'keys'],
    assets: ['assets/lake/key.json'],
    entities: [
      { kind: 'door', cell: 2, id: 'gate', key: 'red' },
      { kind: 'key', cell: 3, id: 'red', asset: 'assets/lake/key.json' },
    ],
  };
  expect(solveGameLevel(lock)).toMatchObject({
    ok: false,
    status: 'solved',
    unreachableAssets: ['assets/lake/key.json'],
  });
});

it('distinguishes exhaustion from impossibility and blocks progression after a failed board', () => {
  const game = {
    version: 2 as const,
    levels: [
      { ...puzzle, next: 'reef' },
      { ...puzzle, id: 'reef', requires: ['lake'] },
    ],
  };
  const report = solveGameManifest(game, { maxStates: 1 });
  expect(report).toMatchObject({
    ok: false,
    levels: [
      { status: 'limit', visited: 1 },
      { status: 'blocked', blockedBy: 'lake', visited: 0 },
    ],
  });
  expect(solveGameManifest(game)).toMatchObject({
    ok: true,
    levels: [
      { id: 'lake', status: 'solved' },
      { id: 'reef', status: 'solved' },
    ],
  });
  expect(() => solveGameManifest({ ...game, levels: [{ ...puzzle, requires: ['reef'] }] })).toThrow(
    /earlier/,
  );
  expect(() => solveGameLevel(puzzle, { maxStates: 0 })).toThrow(/limit/);
  expect(() => solveGameLevel(puzzle, { maxStates: 250001 })).toThrow(/limit/);
  expect(() => solveGameLevel(puzzle, { algorithm: 'unknown' as 'bfs' })).toThrow(/bfs or astar/);
});

it('solves legacy source with original placement and asset rules while enforcing grid-v2 ownership', () => {
  const legacy = {
    id: 'harbor',
    start: 0,
    goal: 14,
    walls: [],
    lights: [5],
    assets: ['assets/palette.json'],
    next: null,
  };
  expect(solveGameManifest(JSON.stringify([legacy])).ok).toBe(true);
  const full = { ...legacy, lights: Array.from({ length: 13 }, (_, index) => index + 1) };
  expect(solveGameManifest(JSON.stringify([full]), { algorithm: 'astar' }).ok).toBe(true);
  expect(() =>
    solveGameManifest(JSON.stringify([{ ...legacy, assets: ['../palette.json'] }])),
  ).toThrow(/local assets/);
  const strict = { version: 2 as const, levels: [{ ...puzzle, assets: legacy.assets }] };
  expect(() => solveGameManifest(strict)).toThrow(/shared assets/);
  expect(() => solveGameManifest(JSON.stringify(strict))).toThrow(/shared assets/);
});
