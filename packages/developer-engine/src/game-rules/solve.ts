import {
  readGameManifest,
  validateGameLevel,
  validateGameManifest,
  type GameLevel,
  type GameManifest,
} from './manifest.js';
import { inaccessible, search, type GameSearchOptions } from './search.js';

function settings(options: GameSearchOptions) {
  const { algorithm = 'bfs', maxStates = 100000 } = options;
  if (algorithm !== 'bfs' && algorithm !== 'astar') throw new Error('Choose bfs or astar.');
  if (!Number.isSafeInteger(maxStates) || maxStates < 1 || maxStates > 250000)
    throw new Error('Choose a state limit from 1 to 250000.');
  return { algorithm, maxStates };
}

function solve(level: GameLevel, options: Required<GameSearchOptions>, blockedBy?: string) {
  const coverage = inaccessible(level);
  const outcome = blockedBy
    ? {
        status: 'blocked' as const,
        blockedBy,
        moves: [],
        difficulty: null,
        visited: 0,
        expanded: 0,
        queued: 0,
      }
    : search(level, options);
  return {
    id: level.id,
    algorithm: options.algorithm,
    ...coverage,
    ...outcome,
    ok: outcome.status === 'solved' && !coverage.unreachableAssets.length,
  };
}

export function solveGameLevel(level: GameLevel, options: GameSearchOptions = {}) {
  // A single board has no knowledge of other levels in its progression.
  const checked = validateGameLevel(level);
  return solve(checked, settings(options));
}

export function solveGameManifest(
  manifest: GameManifest | string,
  options: GameSearchOptions = {},
) {
  // An array source has already passed grid-v1's own layout and asset checks.
  const checked =
    typeof manifest === 'string' ? readGameManifest(manifest) : validateGameManifest(manifest);
  const { algorithm, maxStates } = settings(options);
  let remaining = 1000000,
    visited = 0,
    expanded = 0;
  let blockedBy: string | undefined;
  const levels = checked.levels.map((level) => {
    const result = solve(
      level,
      { algorithm, maxStates: Math.min(remaining, maxStates) },
      blockedBy,
    );
    remaining -= result.queued;
    visited += result.visited;
    expanded += result.expanded;
    if (result.status !== 'solved') blockedBy ??= level.id;
    return result;
  });
  return {
    version: 1 as const,
    ok: levels.every((item) => item.ok),
    algorithm,
    visited,
    expanded,
    levels,
  };
}
