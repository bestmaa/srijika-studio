import type { ProductBlueprintPlan } from '@srijika/developer-engine';

const trail = `import { start, advance, status } from '../../../public/src/features/trail/session.js';
const level = { start: 0, goal: 2, lights: [6], walls: [5] };
const state = start(level);
advance(state, 'ArrowDown');
advance(state, 'ArrowLeft');
if (state.moves || state.cell) throw new Error('Ignored wall or edge.');
for (const key of ['ArrowRight', 'ArrowRight']) advance(state, key);
if (state.won) throw new Error('Gate opened with a light left.');
for (const key of ['ArrowLeft', 'ArrowDown', 'ArrowUp', 'ArrowRight']) advance(state, key);
if (!state.won || status(state) !== 'Trail complete!') throw new Error('Gate stayed closed.');
advance(state, 'ArrowDown');
if (state.cell !== 2 || state.moves !== 6) throw new Error('Moved after finishing.');
if (start(level).lights.size !== 1) throw new Error('Restart lost the light.');`;

const lantern = `import { lantern } from '../../../public/src/features/lantern/lantern.js';
const button = new EventTarget(), output = {};
const stop = lantern(button, output);
const click = () => button.dispatchEvent(new Event('click'));
for (let i = 0; i < 5; i++) click();
if (output.value !== '✦✦✦✦✦') throw new Error('Expected five lights.');
click();
if (output.value !== '·') throw new Error('Expected a fresh sky.');
stop();
click();
if (output.value !== '·') throw new Error('The control stayed connected.');`;

const sculpture = `import { point } from '../../../public/src/features/sculpture/curve.js';
const start = point(0, 0), end = point(2 * Math.PI, 0);
if (Math.hypot(...start) !== 3) throw new Error('Incorrect knot radius.');
if (end.some((x,i) => Math.abs(x - start[i]) > 1e-8)) throw new Error('Open curve.');
const turned = point(0, Math.PI / 2);
if (Math.abs(turned[0]) > 1e-8 || turned[2] !== 3) throw new Error('Turn failed.');`;

export function addOwners(files: Record<string, string>, plan: ProductBlueprintPlan) {
  const primary = plan.primaryOwner;
  if (primary !== 'trail' && primary !== 'lantern' && primary !== 'sculpture')
    throw new Error('Expected a browser owner.');
  files['tests/owners/' + primary + '/flow.test.mjs'] = { trail, lantern, sculpture }[primary];
  for (const owner of plan.ownerOrder) {
    if (owner === primary) continue;
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(owner) || owner.length > 40)
      throw new Error('Invalid browser owner.');
    const required = JSON.stringify(plan.blueprint.dependencies[owner] ?? []);
    files['public/src/features/' + owner + '/progress.js'] = `const required = ${required};

export function complete(finished) {
  const missing = required.filter(id => !finished.has(id));
  if (missing.length) return { missing, finished };
  return { missing, finished: new Set([...finished, '${owner}']) };
}`;
    files['tests/owners/' + owner + '/progress.test.mjs'] =
      `import { complete } from '../../../public/src/features/${owner}/progress.js';
const before = new Set(${required});
const result = complete(before);
if (!result.finished.has('${owner}') || result.missing.length) throw new Error('Progress blocked.');
if (before.has('${owner}')) throw new Error('Changed previous progress.');
const empty = complete(new Set());
if (empty.missing.length !== before.size) throw new Error('Incorrect prerequisites.');`;
  }
}
