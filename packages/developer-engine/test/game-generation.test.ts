import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { generateGameLevels, type GameGenerationOptions } from '../src/game-generation/index.js';
import {
  isGameWon,
  replayGame,
  solveGameManifest,
  type GameLevel,
} from '../src/game-rules/index.js';

const options: GameGenerationOptions = {
  seed: 'salt-marsh',
  prefix: 'reef',
  width: 5,
  height: 3,
  count: 50,
  difficulty: 'normal',
};

function fingerprint(level: GameLevel) {
  return JSON.stringify([level.walls, [...level.lights].sort((a, b) => a - b)]);
}

it('generates a repeatable fifty-level fixture with distinct placements and playable progression', () => {
  const levels = generateGameLevels(options);
  expect(levels).toHaveLength(50);
  expect(createHash('sha256').update(JSON.stringify(levels)).digest('hex')).toBe(
    '4b5558ae12154a648a59b71b8e951cd500f1e951c808cd3babc76e7d72fb9402',
  );
  expect(generateGameLevels(options)).toEqual(levels);
  expect(generateGameLevels({ ...options, seed: 'salt-marsh-2' })).not.toEqual(levels);
  expect(new Set(levels.map(fingerprint)).size).toBe(50);
  const report = solveGameManifest({ version: 2, levels });
  expect(report.ok).toBe(true);
  for (const [index, level] of levels.entries()) {
    expect(level.id).toBe('reef-' + (index + 1));
    expect(level.next).toBe(index === 49 ? null : 'reef-' + (index + 2));
    expect(level.requires).toEqual(index ? ['reef-' + index] : []);
    expect(level.lights).toHaveLength(2);
    expect(isGameWon(level, replayGame(level, report.levels[index]!.moves))).toBe(true);
    for (const cell of level.walls) {
      expect(level.walls).not.toContain(cell + level.width);
      if (cell % level.width !== level.width - 1) expect(level.walls).not.toContain(cell + 1);
    }
  }
});

it('pins exact objectives, reserved floor and walls while preserving the callers data', () => {
  const input: GameGenerationOptions = {
    ...options,
    count: 1,
    width: 6,
    height: 4,
    difficulty: 'hard',
    constraints: { start: 0, goal: 23, lights: [4, 2], walls: [7, 14], floor: [1, 8, 9] },
  };
  const original = structuredClone(input);
  const [board] = generateGameLevels(input);
  expect(board).toMatchObject({
    id: 'reef',
    next: null,
    start: 0,
    goal: 23,
    lights: [4, 2],
    objective: 'collect-in-order',
  });
  expect(board!.walls).toEqual(expect.arrayContaining([7, 14]));
  for (const tile of [1, 8, 9]) expect(board!.walls).not.toContain(tile);
  expect(input).toEqual(original);
});

it.each([
  ['easy', 1, 'collect-all'],
  ['normal', 2, 'collect-all'],
  ['hard', 3, 'collect-in-order'],
] as const)('uses the %s objective profile', (difficulty, count, objective) => {
  for (const level of generateGameLevels({ ...options, count: 5, difficulty })) {
    expect(level.lights).toHaveLength(count);
    expect(level.objective).toBe(objective);
  }
});

it('excludes previous placements, IDs and aliases without rewriting the previous chain', () => {
  const existing = generateGameLevels({ ...options, count: 5 });
  existing[0]!.legacyIds = ['cove'];
  const original = structuredClone(existing);
  const next = generateGameLevels({ ...options, count: 5, prefix: 'shell' }, existing);
  expect(new Set([...existing, ...next].map(fingerprint)).size).toBe(10);
  expect(existing).toEqual(original);
  expect(() => generateGameLevels({ ...options, count: 1, prefix: 'cove' }, existing)).toThrow(
    /already/,
  );
  expect(() => generateGameLevels({ ...options, count: 5 }, existing)).toThrow(/already/);
  expect(() => generateGameLevels({ ...options, count: 252 }, existing)).toThrow(/256/);
});

it.each([
  { prefix: '../../board' },
  { prefix: 'con' },
  { prefix: 'a'.repeat(39) },
  { seed: ' ' },
  { seed: 'a'.repeat(129) },
  { width: 1 },
  { height: 33 },
  { count: 0 },
  { count: 257 },
  { difficulty: 'expert' },
  { width: 2, height: 2, difficulty: 'hard' },
  { constraints: { lights: [] } },
  { constraints: { walls: [0, 1] } },
  { constraints: { walls: [0, 5] } },
  { constraints: { floor: [15] } },
  { constraints: { lights: [1, 1] } },
  { constraints: { start: 0, goal: 0 } },
  { constraints: { start: 0, walls: [0] } },
  { constraints: { lights: [7], floor: [7] } },
  { constraints: { maxAttempts: 129 } },
  { constraints: { maxAttempts: 0 } },
  { constraints: { command: 'anything' } },
])('rejects impossible or unsupported options %j', (override) => {
  expect(() => generateGameLevels({ ...options, ...override } as GameGenerationOptions)).toThrow();
});

it('bounds attempts when pinned tiles trap a start or leave only one unique layout', () => {
  const trapped = {
    ...options,
    constraints: { start: 0, goal: 14, walls: [1, 5], maxAttempts: 3 },
  };
  expect(() => generateGameLevels(trapped)).toThrow(/reef-1 after 3 attempts/);
  const fixed = {
    ...options,
    width: 2,
    height: 2,
    count: 2,
    constraints: { start: 0, goal: 3, lights: [1], floor: [2], maxAttempts: 2 },
  };
  expect(() => generateGameLevels(fixed)).toThrow(/reef-2 after 2 attempts/);
});
