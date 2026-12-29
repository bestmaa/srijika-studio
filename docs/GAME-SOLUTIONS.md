# Checking game solutions

Use the developer engine to check an individual board or a complete progression. For example, with `source` containing the [grid manifest](GAME-RULES.md), inspect the route and replay it.

```ts
import {
  isGameWon,
  readGameManifest,
  replayGame,
  solveGameManifest,
} from '@srijika/developer-engine';

const game = readGameManifest(source);
const report = solveGameManifest(source, { algorithm: 'astar', maxStates: 100000 });
for (const [index, result] of report.levels.entries()) {
  if (result.status === 'solved') {
    const board = game.levels[index]!;
    const replay = replayGame(board, result.moves);
    console.log(result.id, isGameWon(board, replay), result.difficulty);
  } else {
    console.log(result.id, result.status, result.unreachableLights);
  }
}
```

The harbor example takes eight moves. The route changes direction four times and uses four moves beyond the direct Manhattan distance. Compare these three measurements across levels to review the difficulty curve. They depend on the chosen shortest route and do not predict player skill.

Pass the original JSON text to `solveGameManifest` for either grid version. This preserves the five-column layout and legacy asset names when checking a grid-v1 array. Object inputs use the stricter grid-v2 schema and ownership rules.

## Report semantics

`solveGameLevel(level, options)` checks the board on its own. `solveGameManifest(manifest, options)` first validates the entire chain, including unlock requirements. Invalid schemas, overlapping placements, missing levels, cycles and impossible unlock dependencies throw an error before searching. Check the version 1 report's `ok` field and each level's status.

| Status        | Meaning                                                                           |
| ------------- | --------------------------------------------------------------------------------- |
| `solved`      | A shortest path was replayed through the movement rules and finished at the goal. |
| `unreachable` | Search exhausted all reachable states without a win.                              |
| `limit`       | The budget ran out. Solvability remains unknown.                                  |
| `blocked`     | A prior level prevented progression. `blockedBy` identifies it.                   |

`unreachableLights` and `unreachableGoal` describe spatial access after accounting for persistent keys. `unreachableAssets` lists assets bound to inaccessible keys and doors. This additional diagnostic fails `ok` even when the winning route bypasses that entity. Hazard graphics and unbound scenery do not require the player to stand on them. The browser graph separately checks file references.

## Search costs and capabilities

The default `bfs` explores states by move count. `astar` prioritizes the path length plus a Manhattan lower bound, following the listed waypoints for ordered objectives or taking the largest single-light detour for free collection. Each search distinguishes the current cell, remaining lights and collected keys. Every successful route replays through the same rules as the player.

The per-level budget counts queued entries, including improved paths. It defaults to 100,000 and accepts 1–250,000. A manifest has a shared budget of one million entries. Each result reports `visited` distinct states, `expanded` entries examined and `queued` entries admitted. Time and storage may grow exponentially with the number of independent keys and lights.

Only the declared orthogonal grid rules are checked. Custom behavior modules, renderer physics, timers, networking and rewards are outside the search. Run the browser tests for those integrations.
