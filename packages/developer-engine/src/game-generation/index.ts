import { checkedJson } from '../extension-validation.js';
import { validateGameLevel, validateGameManifest, type GameLevel } from '../game-rules/manifest.js';
import { solveGameLevel } from '../game-rules/solve.js';
import { candidate } from './collapse.js';
import { prepare, type GameGenerationOptions } from './constraints.js';

export type { GameGenerationOptions } from './constraints.js';

function layout(level: GameLevel) {
  const sorted = (cells: number[]) => cells.slice().sort((a, b) => a - b);
  return JSON.stringify([level.width, level.height, sorted(level.walls), sorted(level.lights)]);
}

/** Generate an independent chain. The caller owns the link from an existing campaign. */
export function generateGameLevels(
  options: GameGenerationOptions,
  existing: readonly GameLevel[] = [],
): GameLevel[] {
  const plan = prepare(options);
  const { count, prefix, maxAttempts } = plan;
  const previous = checkedJson(existing, 256 * 1024 + 1);
  if (!Array.isArray(previous) || previous.length + count > 256)
    throw new Error('A game can hold at most 256 levels.');
  const levels = previous.map(validateGameLevel);
  const names = new Set(levels.flatMap((level) => [level.id, ...(level.legacyIds ?? [])]));
  const ids = Array.from({ length: count }, (_, index) =>
    count === 1 ? prefix : prefix + '-' + (index + 1),
  );
  for (const id of ids) if (names.has(id)) throw new Error('Level ID already in use: ' + id + '.');
  const seen = new Set(levels.map(layout));
  const results: GameLevel[] = [];
  let attempts = 4096,
    states = 1000000;
  for (const [index, id] of ids.entries()) {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (attempts-- === 0 || states <= 0)
        throw new Error(
          'Generation budget exhausted at ' + id + '. Reduce the batch or simplify constraints.',
        );
      const board = candidate(plan, ids, index, attempt);
      const key = layout(board);
      if (seen.has(key)) continue;
      const result = solveGameLevel(board, {
        algorithm: 'astar',
        maxStates: Math.min(states, 100000),
      });
      states -= result.queued;
      if (!result.ok) continue;
      seen.add(key);
      results.push(board);
      break;
    }
    if (results.length <= index)
      throw new Error(
        'No distinct solved layout for ' +
          id +
          ' after ' +
          maxAttempts +
          ' attempts. Relax the constraints or change the seed.',
      );
  }
  return validateGameManifest({ version: 2, levels: results }).levels;
}
