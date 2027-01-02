import type { ProductBlueprintPlan } from '@srijika/developer-engine';

const lantern = `import test from 'node:test';
import { lantern } from '../../../public/src/features/lantern/lantern.js';
test('cycles the lantern and disconnects its control', () => {
  const button = new EventTarget(), output = {};
  const stop = lantern(button, output);
  const click = () => button.dispatchEvent(new Event('click'));
  for (let i = 0; i < 5; i++) click();
  if (output.value !== '✦✦✦✦✦') throw new Error('Expected five lights.');
  click();
  if (output.value !== '·') throw new Error('Expected a fresh sky.');
  stop();
  click();
  if (output.value !== '·') throw new Error('The control stayed connected.');
});`;

const sculpture = `import test from 'node:test';
import { point } from '../../../public/src/features/sculpture/curve.js';
test('closes and rotates the curve', () => {
  const start = point(0, 0), end = point(2 * Math.PI, 0);
  if (Math.hypot(...start) !== 3) throw new Error('Incorrect knot radius.');
  if (end.some((x,i) => Math.abs(x - start[i]) > 1e-8)) throw new Error('Open curve.');
  const turned = point(0, Math.PI / 2);
  if (Math.abs(turned[0]) > 1e-8 || turned[2] !== 3) throw new Error('Turn failed.');
});`;

export function addOwners(files: Record<string, string>, plan: ProductBlueprintPlan) {
  const primary = plan.primaryOwner;
  if (primary !== 'trail' && primary !== 'lantern' && primary !== 'sculpture')
    throw new Error('Expected a browser owner.');
  if (primary !== 'trail')
    files['tests/owners/' + primary + '/flow.test.mjs'] = { lantern, sculpture }[primary];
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
    files['tests/owners/' + owner + '/progress.test.mjs'] = `import test from 'node:test';
import { complete } from '../../../public/src/features/${owner}/progress.js';
test('records progress and checks prerequisites', () => {
  const before = new Set(${required});
  const result = complete(before);
  if (!result.finished.has('${owner}') || result.missing.length) throw new Error('Progress blocked.');
  if (before.has('${owner}')) throw new Error('Changed previous progress.');
  const empty = complete(new Set());
  if (empty.missing.length !== before.size) throw new Error('Incorrect prerequisites.');
});`;
  }
}
