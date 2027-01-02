import { readGameManifest } from '@srijika/developer-engine';
import { gridViews } from './grid-views.js';

const trail = 'public/src/features/trail/';

const behaviors = `import { customize } from './slots/harbor/behavior.js';
export const behaviors = new Map([['src/features/trail/slots/harbor/behavior.js', customize]]);`;

const prepare = `import { behaviors } from './behaviors.js';

async function readAsset(path) {
  if (!/^assets\\/(?:[\\w-]+\\/)*[\\w-][\\w.-]*$/.test(path)) throw new Error('Invalid asset path.');
  const response = await fetch('./' + path);
  if (!response.ok) throw new Error('Missing asset ' + path);
  return path.endsWith('.json') ? response.json() : response.arrayBuffer();
}

export async function prepare(levels) {
  for (const level of levels) {
    if (!level.behavior) continue;
    const run = behaviors.get(level.behavior);
    if (!run) throw new Error('Register the behavior for ' + level.id);
    const assets = await Promise.all((level.assets ?? []).map(readAsset));
    level.style = run(assets);
  }
}`;

const rules = `function target({ width, height }, cell, key) {
  switch (key) {
    case 'ArrowLeft': return cell % width ? cell - 1 : undefined;
    case 'ArrowRight': return cell % width < width - 1 ? cell + 1 : undefined;
    case 'ArrowUp': return cell >= width ? cell - width : undefined;
    case 'ArrowDown': return cell + width < width * height ? cell + width : undefined;
  }
}

export function move(state, key) {
  if (state.won) return;
  const { level, keys, lights } = state;
  const cell = target(level, state.cell, key);
  if (cell === undefined || level.walls.includes(cell)) return;
  const entity = level.entities.find(item => item.cell === cell);
  if (entity?.kind === 'hazard' || (entity?.kind === 'door' && !keys.includes(entity.key))) return;
  if (entity?.kind === 'key' && !keys.includes(entity.id)) {
    keys.push(entity.id);
    keys.sort();
  }
  if (level.objective !== 'collect-in-order' || lights[0] === cell) {
    state.lights = lights.filter(light => light !== cell);
  }
  state.cell = cell;
  state.moves++;
  state.won = !state.lights.length && cell === level.goal;
}`;

const session = `export { move as advance } from './rules.js';

export function start(level) {
  return { level, cell: level.start, keys: [], lights: [...level.lights], moves: 0, won: false };
}

export function status(state) {
  if (state.won) return 'Trail complete!';
  const count = state.level.entities.filter(e => e.kind === 'key').length;
  const keys = count ? ' · Keys ' + state.keys.length + '/' + count : '';
  const left = state.lights.length;
  const goal = left ? 'Lights left ' + left : 'Reach the mint gate';
  return goal + keys + ' · Tile ' + (state.cell + 1) + ' · Moves ' + state.moves;
}`;

const completion = `export function available(levels, saved) {
  const remaining = new Map(levels.map(level => [level.id, level]));
  const finished = new Set(), unlocked = [];
  let level = levels[0];
  while (level && remaining.delete(level.id)) {
    if (level.requires?.some(id => !finished.has(id))) break;
    unlocked.push(level.id);
    if (!saved.has(level.id) && !level.legacyIds?.some(id => saved.has(id))) break;
    finished.add(level.id);
    level = remaining.get(level.next);
  }
  return { finished, unlocked };
}`;

function progress(name: string) {
  return `import { available } from './completion.js';

const key = 'trail:v2:' + ${JSON.stringify(name)} + ':' + location.pathname;
export function restore(levels) {
  const menu = document.querySelector('#level');
  let saved = [];
  try {
    const ids = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(ids)) saved = ids;
  } catch {}
  const state = available(levels, new Set(saved));
  function update() {
    menu.replaceChildren(...levels.map(level => {
      const option = new Option(level.id, level.id);
      option.disabled = !state.unlocked.includes(level.id);
      return option;
    }));
  }
  update();
  return (id) => {
    state.finished.add(id);
    Object.assign(state, available(levels, state.finished));
    try { localStorage.setItem(key, JSON.stringify([...state.finished])); } catch {}
    update();
    menu.value = id;
  };
}`;
}

const play = `import { start, advance, status } from './session.js';
import { controls } from './input.js';
import { restore } from './progress.js';

export function play(levels, draw) {
  const complete = restore(levels);
  const menu = document.querySelector('#level');
  let state;
  function show() {
    draw(state);
    document.querySelector('#status').textContent = status(state);
  }
  function begin(id) {
    menu.value = id;
    if (!menu.selectedOptions.length || menu.selectedOptions[0].disabled) throw new Error('Locked level');
    state = start(levels.find(item => item.id === id));
    show();
  }
  function step(key) {
    if (state.won) return;
    advance(state, key);
    if (state.won) complete(state.level.id);
    if (state.won && state.level.next) return begin(state.level.next);
    show();
  }
  begin(levels[0].id);
  return controls({ begin, step });
}`;

const test = `import test from 'node:test';
import { start, advance, status } from '../../../public/src/features/trail/session.js';
import { available } from '../../../public/src/features/trail/completion.js';
test('completes the trail and restores progress after a rename', () => {
  const level = {
    id: 'sunrise', width: 4, height: 2, start: 0, goal: 3, walls: [6], next: 'hill',
    lights: [5, 1], objective: 'collect-in-order', legacyIds: ['dawn'],
    entities: [
      { id: 'sun', kind: 'key', cell: 4 }, { id: 'lock', kind: 'door', key: 'sun', cell: 2 },
      { id: 'water', kind: 'hazard', cell: 7 }
    ]
  };
  const state = start(level);
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowRight']) advance(state, key);
  if (state.moves !== 1 || state.lights.length !== 2) throw new Error('Door or order failed.');
  for (const key of ['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp']) advance(state, key);
  if (state.lights.length || !state.keys.includes('sun')) throw new Error('Missing light or key.');
  for (const key of ['ArrowRight', 'ArrowDown', 'ArrowRight', 'ArrowDown']) advance(state, key);
  if (!state.won || state.moves !== 7 || status(state) !== 'Trail complete!') throw new Error('Exit failed.');
  if (start(level).lights.length !== 2) throw new Error('Restart lost a light.');
  const hill = { id: 'hill', requires: ['sunrise'], next: null };
  const saved = available([level, hill], new Set(['dawn']));
  if (!saved.unlocked.includes('hill')) throw new Error('Rename lost progress.');
});`;

export function grid(files: Record<string, string>, name: string, withPhaser: boolean) {
  const manifest = readGameManifest(files['public/levels.json']!);
  const summit = manifest.levels.find((level) => level.id === 'summit')!;
  summit.requires = ['harbor'];
  summit.objective = 'collect-in-order';
  summit.mechanics.push('keys', 'hazards');
  summit.entities = [
    { id: 'sun', kind: 'key', cell: 5 },
    { id: 'lock', kind: 'door', key: 'sun', cell: 9 },
    { id: 'reef', kind: 'hazard', cell: 13 },
  ];
  files['public/levels.json'] = JSON.stringify(manifest, null, 2);
  files[trail + 'behaviors.js'] = behaviors;
  files[trail + 'prepare.js'] = prepare;
  files[trail + 'rules.js'] = rules;
  files[trail + 'session.js'] = session;
  files[trail + 'completion.js'] = completion;
  files[trail + 'progress.js'] = progress(name);
  files[trail + 'play.js'] = play;
  files['tests/owners/trail/flow.test.mjs'] = test;
  gridViews(files, withPhaser);
}
