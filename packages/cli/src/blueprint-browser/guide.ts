import type { ProductBlueprintPlan } from '@srijika/developer-engine';

export function guide(name: string, plan: ProductBlueprintPlan) {
  const { engine, libraries, profile } = plan.blueprint;
  const puzzle = plan.primaryOwner === 'trail';
  const task = puzzle
    ? 'Use the arrow keys or direction buttons. Collect every gold light and move to the mint gate. On Summit, take the violet key, collect bright lights in order, and avoid red spikes. The level menu remembers unlocked stages in this browser. Restart resets the current level.'
    : engine === 'three'
      ? 'The local canvas draws a knot. Pause rotation and use Turn to change the view.'
      : 'Select Add a light five times, then choose Start over. Edit the count and the example in the lantern owner together.';
  const optional =
    engine === 'vanilla'
      ? ''
      : `
## Optional ${engine === 'phaser' ? 'Phaser' : 'Three.js'} renderer

The initial page uses the local ${puzzle ? 'tile board' : 'canvas'}. To try the pinned engine, review package.json, then run \`npm install --ignore-scripts\` and \`npm run vendor\`. Installation can require network access. The vendor step copies the engine and its license from that installation into public/vendor.

Open <http://127.0.0.1:8080/?engine=${engine}> after setup.${engine === 'three' ? ' The full scene needs WebGL 2.' : ''} Remove the query to switch back. If loading fails, check the copied files and repeat the project check.
`;
  const edit = puzzle
    ? `Edit \`public/levels.json\`. The grid-v2 file holds an ordered level chain. Width and height can each range from 2 to 32, with cells numbered from zero in row order. Keep start, goal, lights, walls and entities on distinct cells. Set next to another level ID or null at the end. Doors reference a key ID from the same level. A key opens all matching doors. Hazards block entry. Try \`srijika add level dusk --dry-run\` to preview another level.

The trail owner keeps movement in rules.js, state in session.js, input in input.js and progress in progress.js. Both renderers use play.js. Edit public/assets/harbor.json to change the light color. Register local behavior in behaviors.js using static imports. Keep a renamed stage’s old ID in legacyIds. Completed IDs are stored per project name, site and path. Earlier grid-v1 saves stay with their original projects.`
    : engine === 'three'
      ? 'Edit curve.js and preview.js to change the local projection. The optional scene lives in view.js and orbit.js.'
      : 'Edit lantern.js to change the interaction. The optional list adapter in public/src/shared/items stays idle until you wire it to a reviewed local endpoint.';
  return `# ${name}

${task}

## Run locally

From this directory, use Node.js 22.23.4 or later to run \`node --test\`. The starter and its tests work without installing project dependencies. With Srijika available, run \`srijika check .\` to inspect the saved sources.

Serve only the public directory on loopback. One example with Python 3 is shown below.

\`\`\`sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory public
\`\`\`

Open <http://127.0.0.1:8080/>. Stop the server with Ctrl+C. If a page fails to load, check the URL and the server directory, then reload over HTTP.
${optional}
## Edit the starter

${edit}

The \`${profile}\` profile checks public/src/features and public/src/shared. Start in \`public/src/features/${plan.primaryOwner}/\`. Keep each browser script within 28 lines. Put runnable owner tests under \`tests/owners/<owner>\` and keep level-specific checks under tests.

Owner order is ${plan.ownerOrder.join(', ')}. Each additional owner has a progress.js example that checks prerequisite IDs without importing another owner's private code. Run the matching test before changing its contract.

Library choices are ${libraries.length ? libraries.join(', ') : 'empty'}. Extra choices are recorded for review. Select a version and configure a local import map before using another package in browser code.
`;
}
