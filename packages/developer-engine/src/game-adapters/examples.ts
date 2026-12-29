import type { GameGenre, GameProfile } from './profiles.js';

function actor(owner: string, id: string) {
  const asset = 'assets/' + owner + '/' + id + '.png';
  return { id: owner, player: id, assets: [asset], entities: [{ id, owner, asset }] };
}

/** Data-only examples. Asset names are references for a host supplying its own art. */
export const gameProfileExamples: Record<GameGenre, GameProfile> = {
  puzzle: {
    version: 1,
    id: 'beacon',
    revision: 1,
    genre: 'puzzle',
    level: {
      id: 'beacon',
      width: 3,
      height: 2,
      start: 0,
      goal: 5,
      lights: [1],
      walls: [3],
      next: null,
      movement: 'orthogonal',
      mechanics: ['collect'],
      entities: [],
    },
  },
  platformer: {
    version: 1,
    revision: 1,
    genre: 'platformer',
    ...actor('ridge', 'jumper'),
    heights: [0, 2, 1, 4],
    jump: 3,
  },
  racing: {
    version: 1,
    revision: 1,
    genre: 'racing',
    ...actor('circuit', 'rider'),
    lanes: 3,
    startLane: 1,
    checkpoints: [2, 1, 0],
    laps: 2,
  },
  strategy: {
    version: 1,
    id: 'islands',
    revision: 1,
    genre: 'strategy',
    assets: ['assets/shared/flag.png'],
    entities: [
      { id: 'coral', owner: 'islands', asset: 'assets/shared/flag.png' },
      { id: 'kelp', owner: 'islands' },
    ],
    turns: ['kelp', 'coral'],
    actions: 2,
  },
  '3d': {
    version: 1,
    revision: 1,
    genre: '3d',
    ...actor('orbit', 'probe'),
    bounds: [4, 4, 4],
    start: [0, 0, 0],
    goal: [1, 1, 1],
    camera: { near: 0.1, far: 100, fov: 65 },
  },
};
