import { expect, it } from 'vitest';
import type { BrowserEdge, Issue } from '../src/browser/graph.js';
import {
  gameLevelEdges,
  initialGameState,
  isGameWon,
  readGameManifest,
  replayGame,
  stepGame,
  unlockedGameLevels,
  validateGameLevel,
  validateGameManifest,
  type GameLevel,
  type GameInput,
} from '../src/game-rules/index.js';

const first: GameLevel = {
  id: 'harbor',
  width: 4,
  height: 2,
  start: 0,
  goal: 3,
  walls: [],
  lights: [2, 1],
  next: null,
  movement: 'orthogonal',
  mechanics: ['collect'],
  entities: [],
  objective: 'collect-in-order',
};
const second = { ...first, id: 'beacon' };
const manifest = (levels: unknown[]) => ({ version: 2, levels });
const parse = (...levels: unknown[]) => validateGameManifest(manifest(levels));

it('adapts old arrays through grid-v1 validation and keeps the five-column movement', () => {
  const legacy = {
    id: 'port',
    start: 0,
    goal: 14,
    lights: [5],
    walls: [],
    next: null,
    assets: ['assets/port.json'],
  };
  const game = readGameManifest(JSON.stringify([legacy]));
  expect(game.levels[0]).toMatchObject({ ...legacy, width: 5, height: 3, movement: 'orthogonal' });
  expect(replayGame(game.levels[0]!, ['ArrowDown'])).toEqual({
    cell: 5,
    lights: [],
    keys: [],
    moves: 1,
  });
  expect(() => readGameManifest(JSON.stringify([{ ...legacy, walls: [13, 9] }]))).toThrow(
    /unreachable/i,
  );
  expect(() => gameLevelEdges(JSON.stringify([legacy]), 'levels.json', new Map(), [], [])).toThrow(
    /version 2/,
  );
});

it('honors ordered objectives on a custom board without wrapping or leaving a won state', () => {
  const level = parse(first).levels[0]!;
  const initial = initialGameState(level);
  expect(stepGame(level, initial, 'ArrowLeft')).toBe(initial);
  const exit = replayGame(level, ['ArrowRight', 'ArrowRight', 'ArrowRight']);
  expect(exit).toEqual({ cell: 3, lights: [1], keys: [], moves: 3 });
  expect(stepGame(level, exit, 'ArrowRight')).toBe(exit);
  expect(isGameWon(level, exit)).toBe(false);
  const won = replayGame(level, [
    'ArrowRight',
    'ArrowRight',
    'ArrowLeft',
    'ArrowRight',
    'ArrowRight',
  ]);
  expect(isGameWon(level, won)).toBe(true);
  expect(stepGame(level, won, 'ArrowDown')).toBe(won);
  expect(level).toEqual(first);
  expect(() => replayGame(level, ['Jump' as GameInput])).toThrow(/Unknown/);
});

it('keeps keys while walking through doors and refuses hazard tiles', () => {
  const board = validateGameLevel({
    ...first,
    lights: [2],
    mechanics: ['collect', 'keys', 'hazards'],
    entities: [
      { kind: 'door', id: 'gate', key: 'blue', cell: 1 },
      { kind: 'key', id: 'blue', cell: 4 },
      { kind: 'hazard', id: 'fire', cell: 5 },
    ],
  });
  const state = initialGameState(board);
  expect(stepGame(board, state, 'ArrowRight')).toBe(state);
  const opened = replayGame(board, [
    'ArrowDown',
    'ArrowRight',
    'ArrowUp',
    'ArrowRight',
    'ArrowLeft',
    'ArrowRight',
  ]);
  expect(opened).toEqual({ cell: 1, keys: ['blue'], lights: [2], moves: 5 });
  expect(state.keys).toEqual([]);
});

it('orders progression by next and resolves saved aliases only through completed prerequisites', () => {
  const game = parse(
    { ...first, next: 'beacon', legacyIds: ['port'] },
    { ...first, id: 'dawn', requires: ['beacon'] },
    { ...second, next: 'dawn', requires: ['harbor'] },
  );
  expect(game.levels.map((l) => l.id)).toEqual(['harbor', 'beacon', 'dawn']);
  expect(unlockedGameLevels(game, ['beacon'])).toEqual(['harbor']);
  expect(unlockedGameLevels(game, ['port'])).toEqual(['harbor', 'beacon']);
  expect(unlockedGameLevels(game, ['port', 'beacon'])).toEqual(['harbor', 'beacon', 'dawn']);
  expect(() => parse({ ...first, next: 'harbor' })).toThrow(/cycle/);
  expect(() => parse({ ...first, next: 'gone' })).toThrow(/Missing next/);
  expect(() => parse(first, second)).toThrow(/Unreachable/);
  expect(() => parse({ ...first, requires: ['beacon'], next: 'beacon' }, second)).toThrow(
    /earlier/,
  );
  expect(() => parse({ ...first, next: 'beacon' }, { ...second, requires: ['ghost'] })).toThrow(
    /earlier/,
  );
  expect(() => parse({ ...first, legacyIds: ['beacon'], next: 'beacon' }, second)).toThrow(
    /conflicting/,
  );
});

it.each([
  { width: 33 },
  { height: 0 },
  { movement: 'diagonal' },
  { mechanics: ['keys'] },
  { goal: 8 },
  { walls: [0] },
  { id: 'con' },
  { lights: [1, 1] },
  { behavior: 'src/features/map/slots/beacon/behavior.js' },
  { entities: [{ id: 'blue', kind: 'key', cell: 4 }] },
  { entities: [{ id: 'blue', kind: 'door', cell: 4, key: 'red' }], mechanics: ['collect', 'keys'] },
  {
    entities: [{ id: 'blue', kind: 'key', cell: 4, asset: 'assets/harbor.json' }],
    mechanics: ['collect', 'keys'],
  },
  { assets: ['assets/beacon/map.jpg'] },
  { assets: ['assets/shared/../map.jpg'] },
  { assets: ['assets/harbor.js'] },
  { assets: ['https://invalid.example/map.jpg'] },
  { assets: ['assets/harbor/nul.png'] },
  { assets: ['assets/harbor.json', 'assets/harbor.json'] },
  { script: 'unsafe' },
])('rejects invalid or unsupported level fields %j', (change) => {
  expect(() => parse({ ...first, ...change })).toThrow();
});

it('rejects duplicate keys, excessive input and active objects', () => {
  const source = JSON.stringify(manifest([first])).replace(
    '"width":4',
    '"width":2,"\\u0077idth":4',
  );
  expect(() => readGameManifest(source)).toThrow(/Duplicate/);
  expect(() => readGameManifest(' '.repeat(256 * 1024 + 1))).toThrow(/256/);
  let read = false;
  const active = {
    ...first,
    get width() {
      read = true;
      return 3;
    },
  };
  expect(() => validateGameLevel(active)).toThrow();
  expect(read).toBe(false);
});

it('records level, test, unlock and file edges and flags private slot imports without executing source', () => {
  const behavior = 'src/features/map/slots/harbor/behavior.js';
  const filename = 'public/' + behavior;
  const source = JSON.stringify(
    manifest([
      {
        ...first,
        next: 'beacon',
        behavior,
        assets: ['assets/harbor.json', 'assets/shared/flag.png'],
      },
      { ...second, requires: ['harbor'] },
    ]),
    null,
    2,
  );
  const issues: Issue[] = [],
    edges: BrowserEdge[] = [];
  gameLevelEdges(
    source,
    'public/levels.json',
    new Map([
      [
        filename,
        "throw Error('do not run');\nimport '../beacon/data.js';\nimport('./child.js');\nimport(name);",
      ],
      ['tests/harbor.test.mjs', "import '../public/src/features/map/slots/beacon/behavior.js'"],
      ['public/assets/harbor.json', '{'],
    ]),
    edges,
    issues,
  );
  expect(edges.map((e) => e.kind).sort()).toEqual([
    'asset',
    'asset',
    'behavior',
    'level',
    'level',
    'next',
    'requires',
    'test',
  ]);
  expect(edges.find((e) => e.kind === 'requires')).toMatchObject({
    from: 'level:beacon',
    to: 'level:harbor',
  });
  expect(issues.find((issue) => issue.file === filename && issue.line === 2)?.message).toMatch(
    /cross-level/,
  );
  expect(issues.map((i) => i.message).join(' ')).toMatch(/Invalid JSON.*Missing dependency/);
  expect(issues.filter((i) => i.message.includes('cross-level'))).toHaveLength(2);
  expect(issues.some((i) => i.message.includes('literal'))).toBe(true);
});
