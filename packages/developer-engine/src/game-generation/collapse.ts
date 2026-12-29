import { createHash } from 'node:crypto';
import { gameInputs, neighbor } from '../game-rules/runtime.js';
import type { GameLevel } from '../game-rules/manifest.js';
import type { GenerationPlan } from './constraints.js';

function stream(seed: string, index: number, attempt: number) {
  let state =
    createHash('sha256')
      .update(JSON.stringify([seed, index, attempt]))
      .digest()
      .readUInt32LE() || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

function shuffle(values: number[], random: () => number) {
  for (let i = values.length - 1; i > 0; i--) {
    const other = Math.floor(random() * (i + 1));
    [values[i], values[other]] = [values[other]!, values[i]!];
  }
}

const floor = 1,
  wall = 2,
  open = floor | wall;

function collapse(board: GameLevel, order: number[], chance: number, random: () => number) {
  const domains = new Uint8Array(board.width * board.height).fill(floor);
  for (const cell of [...order, ...board.walls]) domains[cell] = open;
  // A wall removes the wall option from all orthogonal neighbors. A forced
  // floor is compatible with either tile, so no further propagation is needed.
  const fixWall = (cell: number) => {
    if (domains[cell] === floor) throw new Error('Pinned walls cannot share an edge.');
    domains[cell] = wall;
    for (const input of gameInputs) {
      const adjacent = neighbor(board, cell, input);
      if (adjacent !== undefined) domains[adjacent] = floor;
    }
  };
  for (const cell of board.walls) fixWall(cell);
  // Only the remaining unpinned tiles are eligible. Every unresolved domain
  // has the same two weighted possibilities, so a shuffle breaks entropy ties.
  for (const cell of order) {
    if (domains[cell] !== open) continue;
    if (random() < chance) fixWall(cell);
    else domains[cell] = floor;
  }
  return Array.from(domains.keys()).filter((cell) => domains[cell] === wall);
}

export function candidate(
  plan: GenerationPlan,
  ids: string[],
  index: number,
  attempt: number,
): GameLevel {
  const { seed, width, height, difficulty, walls, lightCount, wallChance } = plan;
  const random = stream(seed, index, attempt);
  const order = plan.free.slice();
  shuffle(order, random);
  const start = plan.start ?? order.pop()!;
  const goal = plan.goal ?? order.pop()!;
  const lights = plan.lights.length ? plan.lights : order.splice(-lightCount);
  const board: GameLevel = {
    id: ids[index]!,
    width,
    height,
    start,
    goal,
    lights,
    walls,
    movement: 'orthogonal',
    mechanics: ['collect'],
    entities: [],
    objective: difficulty === 'hard' ? 'collect-in-order' : 'collect-all',
    next: ids[index + 1] ?? null,
    requires: index ? [ids[index - 1]!] : [],
  };
  board.walls = collapse(board, order, wallChance, random);
  return board;
}
