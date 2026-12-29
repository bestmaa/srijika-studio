import type { GameLevel, GameManifest } from './manifest.js';

export const gameInputs = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'] as const;
export type GameInput = (typeof gameInputs)[number];
export interface GameState {
  cell: number;
  lights: number[];
  keys: string[];
  moves: number;
}

export function initialGameState(level: GameLevel): GameState {
  return { cell: level.start, lights: [...level.lights], keys: [], moves: 0 };
}

export function isGameWon(level: GameLevel, state: GameState) {
  return state.cell === level.goal && !state.lights.length;
}

export function neighbor(level: GameLevel, cell: number, input: GameInput) {
  const { width, height } = level;
  switch (input) {
    case 'ArrowUp':
      return cell >= width ? cell - width : undefined;
    case 'ArrowRight':
      return cell % width < width - 1 ? cell + 1 : undefined;
    case 'ArrowDown':
      return cell + width < width * height ? cell + width : undefined;
    case 'ArrowLeft':
      return cell % width > 0 ? cell - 1 : undefined;
  }
}

export function gameStepper(level: GameLevel) {
  const walls = new Set(level.walls);
  const entities = new Map(level.entities.map((item) => [item.cell, item]));
  return (state: GameState, input: GameInput): GameState => {
    if (isGameWon(level, state)) return state;
    const cell = neighbor(level, state.cell, input);
    if (cell === undefined || walls.has(cell)) return state;
    const entity = entities.get(cell);
    if (entity?.kind === 'hazard' || (entity?.kind === 'door' && !state.keys.includes(entity.key!)))
      return state;
    const keys =
      entity?.kind === 'key' && !state.keys.includes(entity.id)
        ? [...state.keys, entity.id].sort()
        : state.keys;
    const collect = level.objective !== 'collect-in-order' || state.lights[0] === cell;
    const lights =
      collect && state.lights.includes(cell)
        ? state.lights.filter((item) => item !== cell)
        : state.lights;
    return { cell, keys, lights, moves: state.moves + 1 };
  };
}

/** Blocked inputs and inputs after the exit preserve the original state. */
export function stepGame(level: GameLevel, state: GameState, input: GameInput): GameState {
  return gameStepper(level)(state, input);
}

export function replayGame(level: GameLevel, inputs: readonly GameInput[]) {
  if (!Array.isArray(inputs) || inputs.length > 250000)
    throw new Error('Expected up to 250000 movement inputs.');
  const step = gameStepper(level);
  let state = initialGameState(level);
  for (const input of inputs as readonly GameInput[]) {
    if (!gameInputs.includes(input)) throw new Error('Unknown game input.');
    state = step(state, input);
  }
  return state;
}

export function unlockedGameLevels(manifest: GameManifest, completed: readonly string[]) {
  const saved = new Set(completed);
  const finished = new Set<string>();
  const unlocked: string[] = [];
  for (const level of manifest.levels) {
    if (level.requires?.some((id) => !finished.has(id))) break;
    unlocked.push(level.id);
    if (!saved.has(level.id) && !level.legacyIds?.some((id) => saved.has(id))) break;
    finished.add(level.id);
  }
  return unlocked;
}
