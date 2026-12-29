# Seeded grid generation

Use `generateGameLevels` to build a repeatable chain for a [grid-v2 game](GAME-RULES.md). Generation returns data in memory. The caller decides where to save the approved chain.

```ts
import { generateGameLevels, solveGameManifest } from '@srijika/developer-engine';

const levels = generateGameLevels({
  seed: 'salt-marsh',
  prefix: 'reef',
  count: 50,
  width: 5,
  height: 3,
  difficulty: 'normal',
});

const report = solveGameManifest({ version: 2, levels });
console.log(
  report.ok,
  report.levels.map((board) => board.difficulty?.steps),
);
```

The example produces `reef-1` through `reef-50`. The first board starts at cell 2, ends at 10, has lights at 4 and 8 and a wall at 9. Each board after the first requires its predecessor. The last board has `next: null`. A single-board request uses the exact prefix.

## Choosing constraints

Choose 1–256 levels, sides of 2–32 cells and a nonempty seed of up to 128 characters. Leave room in the 40-character ID for the numbered suffix. The manifest size and structure limits still apply.

| Difficulty | Default lights | Objective    | Wall weight |
| ---------- | -------------: | ------------ | ----------: |
| easy       |              1 | any order    |         10% |
| normal     |              2 | any order    |         23% |
| hard       |              3 | listed order |         40% |

Weights apply when deciding an unresolved tile. Compatibility and route checks affect the final distribution. Difficulty is a design preset. Inspect [solution lengths and turns](GAME-SOLUTIONS.md) to review actual routes.

Use the optional `constraints` object to reserve tiles. Each field is optional. For example, the following pins the start and exit, sets two objectives, fixes a wall and reserves two empty tiles on the five-column board.

```json
{
  "start": 0,
  "goal": 14,
  "lights": [4, 12],
  "walls": [7],
  "floor": [1, 2],
  "maxAttempts": 32
}
```

All supplied positions must be distinct and in bounds. `lights` replaces the preset objectives with exactly 1–12 chosen positions. `walls` fixes a minimum set, and `floor` keeps the selected tiles empty. Walls cannot touch along an edge. Diagonal contact is allowed.

## Reproducibility and limits

Each board and retry uses a deterministic stream derived from the seed, board index and attempt number. After reserving objectives and endpoints, wave function collapse assigns floor or wall. Every unresolved tile has the same two weighted possibilities. A seeded shuffle resolves these ties. Choosing a wall forces all orthogonal neighbors to floor.

Each accepted board passes a shortest-path search and replay. The generator excludes repeated wall and light placements for the same dimensions, even if the start, goal or light order changed. Supply previously generated levels as the second argument to exclude their placements, IDs and saved aliases. The previous chain stays unchanged. The caller links the old tail to the new head and validates the combined manifest before saving.

Generation allows 1–128 attempts per board, defaulting to 32. The whole request has 4,096 attempts and one million queued search entries, with at most 100,000 entries per candidate. An impossible placement or exhausted budget throws and returns no partial chain. Try fewer boards, fewer fixed tiles or another seed. A budget error alone cannot establish that a layout is impossible.
