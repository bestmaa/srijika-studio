# Create a game or custom browser app

Both starters use the same preview and approval flow. Choose a new lowercase
directory name. Review the proposed owner order, libraries and checks, then
replace `PLAN_ID` with the ID from that preview.

```sh
srijika create light-trail --blueprint game --json
srijika create light-trail --blueprint game --apply PLAN_ID
cd light-trail
node --test
srijika check .
python3 -m http.server 8080 --bind 127.0.0.1 --directory public
```

Open <http://127.0.0.1:8080/>. The local game and tests work immediately,
without installing packages in the new project. Serve only `public/`. Stop
the server with Ctrl+C. The creation step never starts a server or executes
the generated tests.

## Play and edit

Move with the arrow keys or the four direction buttons. On Harbor, go up,
right four times, then down. On Summit, go down twice, then up twice,
right four times and down twice. The violet key opens the matching lock.
Collect the bright light before the outlined one. Red spikes block entry. Use Restart to reset the current stage. The level menu remembers
unlocked IDs in this browser when local storage is available.

Edit `public/levels.json`. The starter uses a `grid-v2` object with two
five-by-three examples. Use 2 to 32 rows and columns. Cell numbers start at
zero and increase across each row. Keep the start, goal, walls, lights and
entities on distinct cells. Change the walls, lights or goal, then repeat
the checks. Preview another
level with `srijika add level dusk --dry-run`. Check that each next link,
behavior and asset still points at its intended level. To change Harbor's
light color, edit `public/assets/harbor.json`. Register level behaviors in
`public/src/features/trail/behaviors.js` using static imports. The sample
uses JSON palettes. Other binary assets reach a registered behavior as
array buffers. Supply your own drawing code for custom art.

Completed IDs are saved by project name, site and path. Keep old IDs in
`legacyIds` when renaming a stage. The next chain and prerequisites still
apply when restoring progress. Storage failures leave play available in
memory. Classic grid-v1 projects keep their earlier files and saves. New
projects leave the unscoped grid-v1 save data untouched.

Under `public/src/features/trail/`, rules and session state are separate
from input, saved progress and drawing. Both the native browser board and
optional Phaser scene use `play.js`. Use the generated owner test to check
walls, movement, completion and restart before trying a new renderer.
See [Game profiles](GAME-ADAPTERS.md) for platform, racing, turn-based and
3D integrations, capability checks and saved replays.

## Choose a custom app

Use `--blueprint custom` for a small interactive lantern. To select an engine
and add a second owner, save the following example as `project.json`.

```json
{
  "version": 1,
  "id": "custom",
  "engine": "three",
  "owners": ["sculpture", "history"],
  "dependencies": { "history": ["sculpture"] },
  "libraries": ["three"]
}
```

Run `srijika create orbit-study --blueprint project.json --json`, review its
plan, then repeat with `--apply PLAN_ID` using that plan's ID. Run the same
checks and local server from the new directory. Select Pause and Turn to
explore the canvas knot.

| Blueprint | Engine                      | Required owner | Initial page       |
| --------- | --------------------------- | -------------- | ------------------ |
| game      | phaser (default) or vanilla | trail          | Tile puzzle        |
| custom    | vanilla (default)           | lantern        | Five-light counter |
| custom    | three                       | sculpture      | Canvas knot        |
| custom    | phaser                      | trail          | Tile puzzle        |

The [product profile](PRODUCT-PROFILES.md) uses `public/src/features` for
owners and `public/src/shared` for shared operations. Keep browser scripts
within 28 lines. Each additional owner includes a runnable example that
checks its prerequisites using completed IDs. Mapped tests under
`tests/owners/<owner>/` can import that owner's implementation. Existing
flat `tests/<level>.test.mjs` files still link to their levels. Both layouts
run with `node --test`.

## Optional renderer and recovery

The generated package file pins the selected engine. Review it before
using `npm install --ignore-scripts` and `npm run vendor`. Installation can
use the network. The vendor step copies the local package and license.
Open `/?engine=phaser` for the optional puzzle renderer or `/?engine=three`
for the WebGL 2 sculpture. Remove the query to return to the local view.
Additional library choices are recorded in the blueprint for review. Choose
versions and local import mappings separately before using them.

If the definition or destination changes, preview again. Use a fresh
directory to preserve existing edits. If an optional engine fails, check
vendor files, browser capabilities and the local URL. Check invalid level
references and owner diagnostics before reloading. Run `node --test` after
editing the examples to verify their behavior.
