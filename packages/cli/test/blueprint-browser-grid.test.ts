import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it, onTestFinished } from 'vitest';
import {
  isGameWon,
  planProductBlueprint,
  readGameManifest,
  replayGame,
  unlockedGameLevels,
  validateGameManifest,
  type GameInput,
  type GameLevel,
} from '@srijika/developer-engine';
import { writeBrowserBlueprint } from '../src/blueprint-browser/index.js';

const up = 'ArrowUp',
  down = 'ArrowDown',
  left = 'ArrowLeft',
  right = 'ArrowRight';

const narrow: GameLevel = {
  id: 'pier',
  width: 2,
  height: 6,
  start: 0,
  goal: 11,
  lights: [8, 1],
  walls: [9],
  next: null,
  movement: 'orthogonal',
  mechanics: ['collect', 'keys', 'hazards'],
  entities: [
    { id: 'zinc', kind: 'key', cell: 2 },
    { id: 'amber', kind: 'key', cell: 4 },
    { id: 'lower', kind: 'door', cell: 6, key: 'amber' },
    { id: 'upper', kind: 'door', cell: 3, key: 'zinc' },
    { id: 'rocks', kind: 'hazard', cell: 5 },
  ],
  objective: 'collect-in-order',
};

const inputs: GameInput[][] = [
  [right, up, right, right, right, right, down, left],
  [
    up,
    right,
    right,
    right,
    right,
    down,
    left,
    left,
    left,
    left,
    down,
    down,
    right,
    right,
    right,
    up,
    up,
    right,
    right,
    down,
    down,
    left,
  ],
  [
    up,
    left,
    right,
    right,
    down,
    left,
    down,
    down,
    right,
    up,
    right,
    down,
    left,
    down,
    down,
    down,
    up,
    up,
    up,
    up,
    right,
    left,
    down,
    down,
    down,
    down,
    down,
    right,
    up,
  ],
];

const exercise = `
import { advance, start } from './public/src/features/trail/session.js';
import { mark } from './public/src/features/trail/marks.js';
import { available } from './public/src/features/trail/completion.js';
const { levels, inputs, saves } = JSON.parse(process.argv[1]);
const frames = levels.map((level, i) => {
  const state = start(level);
  return inputs[i].map(key => {
    advance(state, key);
    const { level, won, ...data } = state;
    const marks = Array.from({ length: level.width * level.height }, (_, j) => mark(state, j));
    return { data: structuredClone(data), won, marks };
  });
});
const unlocked = saves.map(save => available(levels, new Set(save)).unlocked);
console.log(JSON.stringify({ frames, unlocked }));`;

it.each(['vanilla', 'phaser'] as const)(
  'matches the engine replay and save rules for %s',
  async (engine) => {
    const parent = await mkdtemp(join(tmpdir(), 'browser-levels-'));
    onTestFinished(() => rm(parent, { recursive: true, force: true }));
    const root = join(parent, 'sample');
    await writeBrowserBlueprint(
      root,
      'sample',
      planProductBlueprint({ version: 1, id: 'game', engine }),
    );
    const manifest = readGameManifest(await readFile(join(root, 'public/levels.json'), 'utf8'));
    const [harbor, summit] = manifest.levels;
    const { levels } = validateGameManifest({
      version: 2,
      levels: [{ ...harbor, legacyIds: ['bay'] }, { ...summit, next: narrow.id }, narrow],
    });
    const saves = [
      [],
      ['summit'],
      ['bay'],
      ['harbor', 'summit'],
      ['unknown'],
      ['bay', 'summit', 'pier'],
    ];
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['--input-type=module', '--eval', exercise, JSON.stringify({ levels, inputs, saves })],
      { cwd: root, timeout: 10000 },
    );
    const result = JSON.parse(stdout) as {
      frames: { data: unknown; won: boolean; marks: string[] }[][];
      unlocked: string[][];
    };
    expect(result.unlocked).toEqual(
      saves.map((save) => unlockedGameLevels({ version: 2, levels }, save)),
    );
    for (const [index, level] of levels.entries()) {
      const frames = result.frames[index]!;
      for (const [i, frame] of frames.entries()) {
        const expected = replayGame(level, inputs[index]!.slice(0, i + 1));
        expect(frame.data).toEqual(expected);
        expect(frame.won).toBe(isGameWon(level, expected));
      }
      expect(frames.at(-1)?.won).toBe(true);
    }
    expect(result.frames[1]![0]!.marks).toEqual(
      expect.arrayContaining(['key', 'door', 'light', 'later', 'hazard']),
    );
    expect(result.frames[1]!.at(-1)!.marks.filter(Boolean)).toEqual([
      'wall',
      'wall',
      'hazard',
      'gate',
    ]);
    const progress = await readFile(join(root, 'public/src/features/trail/progress.js'), 'utf8');
    expect(progress).toContain("'trail:v2:'");
    expect(progress).toContain('"sample"');
    if (engine === 'phaser') {
      const board = await readFile(join(root, 'public/src/features/trail/board.js'), 'utf8');
      expect(board).toContain("from './marks.js'");
    }
  },
);
