# Game profiles and interchangeable views

The developer engine includes five local, data-only examples. They exercise
different controls and rules. Only the puzzle uses a grid manifest. The
[game blueprint](BLUEPRINT-BROWSER.md) creates a complete browser puzzle.
The other profiles are small playable simulations for a host to integrate.

## Run and switch views

In a workspace package with access to `@srijika/developer-engine`, try this
example. The text renderer accepts a writable textContent property, including
a browser output element in an integration that provides the engine. A
custom renderer can use a separate host, terminal, canvas or test harness.

```ts
import { createGameSample, gameProfileExamples, gameTextRenderer } from '@srijika/developer-engine';

const output = { textContent: '' };
const profile = gameProfileExamples.racing;
const sample = createGameSample(profile, gameTextRenderer(output));
sample.step('ArrowRight');
sample.step('ArrowUp');
console.log(output.textContent);

sample.swap({
  views: ['track'],
  draw(frame) {
    if (frame.genre === 'racing') console.log(frame.lane, frame.checkpoint);
  },
});
sample.step('ArrowLeft');
const resumed = createGameSample(profile, gameTextRenderer(output), sample.save());
console.log(resumed.frame());
```

Use `gameCapabilities[genre]` to list controls and the required view.
A renderer receives copies of the frame and profile. Swapping it draws the
current state immediately and keeps the input history. An unsupported view
or control raises an error. Leave the existing view mounted if a swap fails.

| Profile    | View      | Sample controls and rules                                                                                                   |
| ---------- | --------- | --------------------------------------------------------------------------------------------------------------------------- |
| puzzle     | grid      | Move with the arrows. Collect the light and reach the exit. The example takes Right, Right, Down.                           |
| platformer | platforms | Left and Right jump to adjacent heights. Climb no more than the configured jump distance. Reach the last platform.          |
| racing     | track     | Left and Right change lanes. Up passes the next checkpoint in its lane. Drive all checkpoints for each lap.                 |
| strategy   | turns     | Space spends one action. Enter passes the turn and refreshes the next player's budget. Each entity gets one turn per round. |
| 3d         | world     | Use the arrows for the first two axes and PageUp or PageDown for depth. Reach the goal inside the configured bounds.        |

Use the full control names, for example `ArrowLeft`, `ArrowUp` and `PageDown`.
For keyboard bindings pass the matching `KeyboardEvent.code`. Only forward
controls supported by that sample. A renderer owns its event listeners and
must remove them when its host closes.

## Edit a profile and recover a save

Copy a fixture from `packages/developer-engine/src/game-adapters/examples.ts`.
Run `validateGameProfile` before offering it for play. The checker accepts
version 1 JSON data up to 64 KiB. It checks dimensions, positions, controls
implied by the genre, and entity references. A puzzle embeds a single
grid-v2 level with its own matching ID. Other genres declare local entity
IDs and owners, then reference a local player or the exact turn order.
Declare each entity asset in the inventory under `assets/<profile-id>/` or
`assets/shared/`. The example paths describe where the host supplies art.
The text view needs no art, rendering package or download.

Store the result of `sample.save()` as JSON. Restore with the same profile
ID, genre and revision. Saves replay at most 4,096 control inputs. Bump
the revision when changing gameplay or layout incompatibly. The revision
is an author-managed compatibility promise. The loader cannot detect an
unannounced rule change. Retain an incompatible save for the earlier
profile or start a new sample without the third argument. The replay is
local and editable. A server must verify scores or rewards independently.

## Limits and verification

The samples check discrete movement, turn order, track gates and bounded
coordinates. They do not model continuous physics, network timing or
camera visibility. File contents, GPU support, custom drawing code and
event cleanup require testing in the target runtime.

Run the checks from the repository root.

```sh
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/game-adapters.test.ts
pnpm --filter @srijika/cli exec vitest run --config vitest.config.ts test/blueprint-browser.test.ts test/blueprint-browser-grid.test.ts
```

For a visual check, complete both generated levels with the tile board
and the optional Phaser view. Switch views and confirm the level menu
keeps unlocked stages. Try an invalid vendor path to check the local
fallback, then restore the vendor files.
