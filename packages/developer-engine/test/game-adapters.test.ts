import { expect, it } from 'vitest';
import {
  createGameSample,
  gameCapabilities,
  gameProfileExamples as examples,
  gameTextRenderer,
  validateGameProfile,
  type GameFrame,
  type GameGenre,
  type GameRenderer,
} from '../src/game-adapters/index.js';

const right = 'ArrowRight',
  left = 'ArrowLeft',
  up = 'ArrowUp';
const lap = [right, up, left, up, left, up];
const runs: [GameGenre, string[], Partial<GameFrame>][] = [
  ['puzzle', [right, right, 'ArrowDown'], { genre: 'puzzle', won: true }],
  [
    'platformer',
    [left, right, right, right],
    { genre: 'platformer', platform: 3, height: 4, won: true },
  ],
  ['racing', [up, ...lap, right, ...lap], { genre: 'racing', completedLaps: 2, won: true }],
  [
    'strategy',
    ['Enter', 'Space'],
    { genre: 'strategy', active: 'coral', actionsLeft: 1, round: 1 },
  ],
  ['3d', [left, 'PageDown', up, 'PageUp', right], { genre: '3d', position: [1, 1, 1], won: true }],
];

const output = () => ({ textContent: '' });
it.each(runs)('plays %s, swaps renderers and restores a checked replay', (genre, keys, result) => {
  const host = output();
  const sample = createGameSample(examples[genre], gameTextRenderer(host));
  const frames: GameFrame[] = [];
  const custom: GameRenderer = {
    views: [gameCapabilities[genre].view],
    draw(frame, profile) {
      frames.push(structuredClone(frame));
      profile.id = 'other';
      if (frame.genre === '3d') frame.position[0] = 99;
      if (frame.genre === 'puzzle') frame.state.lights.pop();
    },
  };
  expect(() => sample.step('Escape')).toThrow('Unsupported control');
  expect(() => sample.swap({ views: [], draw() {} })).toThrow('Renderer requires');
  sample.step(keys[0]!);
  expect(host.textContent).toContain(JSON.stringify(sample.frame()));
  const before = sample.save();
  sample.swap(custom);
  expect(sample.save()).toEqual(before);
  expect(frames[0]).toEqual(sample.frame());
  keys.slice(1).forEach((key) => sample.step(key));
  expect(sample.frame()).toMatchObject(result);
  expect(frames.at(-1)).toEqual(sample.frame());
  const saved = sample.save();
  expect(saved).toEqual({ version: 1, genre, id: examples[genre].id, revision: 1, inputs: keys });
  const restored = createGameSample(examples[genre], gameTextRenderer(output()), saved);
  saved.inputs.pop();
  expect(restored.frame()).toEqual(sample.frame());
  expect(restored.save()).toEqual(sample.save());
});

it('checks each genre independently and rejects mismatched control sets', () => {
  expect(() => validateGameProfile({ ...examples.puzzle, id: 'other' })).toThrow('puzzle ID');
  expect(() => validateGameProfile({ ...examples.platformer, jump: 1 })).toThrow('jump limit');
  expect(() => validateGameProfile({ ...examples.racing, lanes: 2 })).toThrow('track');
  expect(() => validateGameProfile({ ...examples.strategy, turns: ['coral', 'shore'] })).toThrow(
    'turn order',
  );
  expect(() =>
    validateGameProfile({ ...examples['3d'], camera: { near: 8, far: 2, fov: 60 } }),
  ).toThrow('camera');
  expect(() => validateGameProfile({ ...examples['3d'], goal: [1, 4, 0] })).toThrow('positions');
  expect(() => validateGameProfile({ ...examples.puzzle, jump: 2 })).toThrow('genre');
  expect(() => validateGameProfile({ ...examples.racing, genre: 'flying' })).toThrow('genre');
  const trail = createGameSample(examples.platformer, gameTextRenderer(output()));
  expect(() => trail.step('ArrowUp')).toThrow('platformer');
  expect(trail.save().inputs).toHaveLength(0);
});

it('keeps asset paths, declared entities and player ownership local', () => {
  const profile = examples.racing;
  if (profile.genre !== 'racing') throw new Error('Expected track.');
  for (const path of [
    'assets/other/ship.png',
    'assets/circuit/../ship.png',
    'assets/circuit/nul.png',
    'https://example.org/ship.png',
  ])
    expect(() => validateGameProfile({ ...profile, assets: [path] })).toThrow('asset path');
  expect(() => validateGameProfile({ ...profile, assets: [] })).toThrow('Declare');
  expect(() => validateGameProfile({ ...profile, player: 'guest' })).toThrow('player');
  expect(() =>
    validateGameProfile({ ...profile, entities: [{ id: 'rider', owner: 'other' }] }),
  ).toThrow('owned');
  expect(() =>
    validateGameProfile({ ...profile, entities: [...profile.entities, ...profile.entities] }),
  ).toThrow('unique');
});

it('requires a compatible bounded save before drawing', () => {
  const host = output();
  const renderer = gameTextRenderer(host);
  const save = { version: 1, id: 'ridge', genre: 'platformer', revision: 1, inputs: [right] };
  for (const patch of [
    { version: 2 },
    { id: 'other' },
    { genre: 'racing' },
    { revision: 2 },
    { inputs: ['Enter'] },
    { inputs: [1] },
    { inputs: Array<string>(4097).fill(right) },
    { state: {} },
  ])
    expect(() => createGameSample(examples.platformer, renderer, { ...save, ...patch })).toThrow(
      'Incompatible',
    );
  expect(host.textContent).toBe('');
  const full = createGameSample(examples.platformer, renderer, {
    ...save,
    inputs: Array<string>(4096).fill(left),
  });
  expect(() => full.step(right)).toThrow('Replay limit');
});
