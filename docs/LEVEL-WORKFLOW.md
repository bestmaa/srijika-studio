# Add levels without replacing an existing game

Start in an empty parent directory. These examples use the local CLI. Each approval belongs to one preview. Replace the placeholder with the corresponding value from JSON.

```sh
srijika create island --blueprint game --json
srijika create island --blueprint game --apply <creation-plan-id>
cd island
node --test
srijika game check --algorithm bfs
srijika add level dusk --json
srijika add level dusk --apply <level-plan-id>
```

The `grid-v2` starter plays offline. Serve its `public` directory over HTTP and follow the [browser walkthrough](BLUEPRINT-BROWSER.md) for controls, saving and optional renderers. An existing `grid-v1` project still uses the original array, fixed dimensions and `add level` workflow. Preview that older operation with `--dry-run`. Keep that renderer with its matching manifest. Generate a separate v2 project to try configurable boards.

## Make a campaign

```sh
srijika game generate dawn --count 50 --seed lake --width 7 --height 5 --difficulty normal --json
srijika game generate dawn --count 50 --seed lake --width 7 --height 5 --difficulty normal --apply <campaign-plan-id>
srijika check .
srijika game check --algorithm astar --json
node --test
```

The preview names the previous exit, next level, owner, files and affected tests. Repeating the same request against the same saved inputs returns the same plan. Changing the seed, changing a source, targeting a different project or adding a conflicting file requires another review. Plans do not overwrite custom registries. Use `--layout-only` to retain custom behavior wiring.

| File                                                        | Purpose                                              |
| ----------------------------------------------------------- | ---------------------------------------------------- |
| `public/levels.json`                                        | Dimensions, objectives, unlocks and next links       |
| `public/assets/dusk.json`                                   | Editable local palette                               |
| `public/src/features/trail/slots/dusk/behavior.js`          | Per-level behavior                                   |
| `public/src/features/trail/behaviors.js` and numbered pages | Static imports divided into small modules            |
| `tests/dusk.test.mjs`                                       | Local test for the registered behavior               |
| `srijika.levels.last.json`                                  | One previous manifest and the applied batch identity |

The solver follows [grid rules](GAME-RULES.md) and replays moves. A search limit or blocked objective is a failed check. Adjust `--max-states` within the [solver limits](GAME-SOLUTIONS.md). Check rendering, timing and controls separately. See [seeded generation](GAME-GENERATION.md) for constraints and [game profiles](GAME-ADAPTERS.md) for other genres.

## Restore the last batch

```sh
srijika game undo --json
srijika game undo --apply <undo-plan-id>
srijika check .
node --test
```

Undo covers only the latest batch. Review all listed removals. The CLI reconstructs registered paths and checks the expected bytes before it writes. A local edit or an inconsistent recovery record stops the operation. Save your work in version control before extending a campaign. To retain manual changes to the manifest, move the last recovery record outside the project after reviewing it and create a fresh preview. Keep older versions in version control.

The file writer rolls back failed writes. If the process or machine stops abruptly, compare the affected paths and any backup files with the saved project before retrying. The CLI does not execute generated tests during preview or approval.
