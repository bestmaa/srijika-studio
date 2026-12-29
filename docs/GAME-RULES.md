# Grid game rules

The `grid-v2` browser profile uses a versioned JSON object. The rules can be read, stepped and replayed without rendering a frame. Existing `grid-v1` projects keep the five-column, three-row array format and its original validation.

```json
{
  "version": 2,
  "levels": [
    {
      "id": "harbor",
      "width": 5,
      "height": 2,
      "start": 0,
      "goal": 4,
      "lights": [3, 2],
      "walls": [],
      "movement": "orthogonal",
      "objective": "collect-in-order",
      "mechanics": ["collect", "keys", "hazards"],
      "entities": [
        { "kind": "key", "id": "blue", "cell": 5 },
        { "kind": "door", "id": "gate", "cell": 1, "key": "blue" },
        { "kind": "hazard", "id": "fire", "cell": 6 }
      ],
      "next": null
    }
  ]
}
```

Use `readGameManifest(text)` for a JSON file and `validateGameManifest(value)` for version 2 data. Both return levels in play order. The reader also adapts old arrays for playback, preserving their local references. When migrating to version 2, check those references against the stricter ownership rules. Use `validateGameLevel(value)` for a single board before editing it. Only the manifest validator checks links between boards.

## Board and progression

- A manifest holds 1–256 levels within 256 KiB and 32,768 data values. IDs use lowercase letters, digits and single internal hyphens, begin with a letter and fit in 40 characters. Choose portable file names.
- Each side has 2–32 cells. Number cells left to right, then top to bottom, starting at zero. Start, goal, 1–12 lights, walls and entity positions must all be distinct and in bounds.
- Enable `collect`. Add `keys` for keys and doors or `hazards` for hazards. A board allows 64 entities including up to eight keys. Each entity ID is unique on its board. A door names one key on that board.
- Start at the first level and follow `next` to the final `null`. This chain must visit each level exactly once. Optional `requires` lists additional explicit prerequisites by earlier level ID. Cycles, skipped boards, unknown IDs and forward unlocks are errors.
- Supply the previous names of a renamed level in `legacyIds`. A name can belong to only one level. `unlockedGameLevels(manifest, completedIds)` accepts current or previous names. It unlocks through the first unfinished board. A later saved completion cannot skip an earlier gap.

## Inputs, physics and saves

`initialGameState(level)` starts with empty keys and all lights remaining. Pass the state and one of `ArrowUp`, `ArrowRight`, `ArrowDown`, `ArrowLeft` to `stepGame(level, state, input)`. A successful input moves one tile and increments the move counter. Bounds, walls, hazards and locked doors block movement. Keys persist for the level. Doors never consume them.

The default `collect-all` objective allows any order. With `collect-in-order`, only the first remaining light activates. Visiting another light early leaves it in place. Crossing the goal early is legal. `isGameWon(level, state)` becomes true at the goal after collecting all lights. Further movement leaves that state unchanged.

In the example, move down for the blue key, up to the start, then right three times. Go left to collect the second light and right twice to win. `replayGame(level, inputs)` applies the same transitions from the beginning.

A renderer maps keyboard, pointer or controller events to inputs and displays the resulting state. Keep timing, animation, physics beyond these tile rules, audio and storage in the host. Persist completed level IDs separately from transient coordinates or key inventory. The host owns reward decisions. A client completion flag or a saved ID is insufficient evidence for a trusted reward.

## Files and ownership

Declare optional `assets` as paths under the public directory. Use `assets/harbor.json`, `assets/harbor/<file>` for a private asset or `assets/shared/<file>` for shared resources. Entity `asset` must also appear in its board's list. Allowed extensions are JSON, PNG, WebP, JPEG, JPG, GIF, WAV, MP3, OGG, GLB, glTF and BIN in lowercase.

An optional `behavior` points to `src/features/<owner>/slots/<level-id>/behavior.js` or its `.mjs` equivalent. Keep private imports within the level. Put reusable logic in shared code. The browser graph links declared files, next levels, prerequisites and existing `tests/<level-id>.test.js` or `.test.mjs` files. It checks missing references, malformed JSON assets and direct private slot imports without running source. Runtime behavior and decoded media still need browser tests.

See [route checks](GAME-SOLUTIONS.md) and [seeded generation](GAME-GENERATION.md).
