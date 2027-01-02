export const gamePanel = `
<div class="toolbar">
  <label>Level <select id="level"></select></label>
  <button id="restart" type="button">Restart</button>
</div>
<div id="stage" aria-label="Five columns by three rows"></div>
<p id="status" role="status">Starting the game…</p>
<nav aria-label="Move">
  <button data-key="ArrowLeft" aria-label="Left">←</button>
  <button data-key="ArrowUp" aria-label="Up">↑</button>
  <button data-key="ArrowDown" aria-label="Down">↓</button>
  <button data-key="ArrowRight" aria-label="Right">→</button>
</nav>`;

export const gameFiles = {
  'public/assets/harbor.json': '{ "light": "#ffcb63" }',
  'public/src/features/trail/slots/harbor/behavior.js': `export function customize([palette]) {
  if (!/^#[0-9a-f]{6}$/i.test(palette?.light)) throw new Error('Expected a six-digit light color.');
  return { light: parseInt(palette.light.slice(1), 16) };
}`,
  'tests/harbor.test.mjs': `import test from 'node:test';
import { customize } from '../public/src/features/trail/slots/harbor/behavior.js';
test('converts the Harbor light color', () => {
  const { light } = customize([{ light: '#ffcb63' }]);
  if (light !== 0xffcb63) throw new Error('Unexpected Harbor light.');
});`,
  'public/src/features/trail/prepare.js': `import { customize } from './slots/harbor/behavior.js';

const behaviors = new Map([['src/features/trail/slots/harbor/behavior.js', customize]]);
async function readAsset(path) {
  if (!/^assets\\/(?:[\\w-]+\\/)*[\\w-][\\w.-]*$/.test(path)) throw new Error('Invalid asset path.');
  const response = await fetch('./' + path);
  if (!response.ok) throw new Error('Missing level asset ' + path);
  return response.json();
}
export async function prepare(levels) {
  for (const level of levels) {
    const assets = await Promise.all((level.assets ?? []).map(readAsset));
    if (!level.behavior) continue;
    const run = behaviors.get(level.behavior);
    if (!run) throw new Error('Register the behavior for ' + level.id);
    level.style = run(assets);
  }
}`,
  'public/levels.json': JSON.stringify(
    [
      {
        id: 'harbor',
        start: 5,
        goal: 9,
        lights: [2],
        walls: [6, 8],
        next: 'summit',
        assets: ['assets/harbor.json'],
        behavior: 'src/features/trail/slots/harbor/behavior.js',
      },
      { id: 'summit', start: 0, goal: 14, lights: [10, 4], walls: [6, 8], next: null },
    ],
    null,
    2,
  ),
  'public/src/main.js': `let hint = 'Game engine missing. Run npm install and npm run vendor, then reload.';
try {
  if (!globalThis.Phaser) throw new Error(hint);
  hint = 'Game files missing. Serve the full public folder over HTTP.';
  const { Trail } = await import('./features/trail/scene.js');
  hint = 'Check levels.json and run srijika check before serving the game.';
  const response = await fetch('./levels.json');
  if (!response.ok) throw new Error(hint);
  const levels = await response.json();
  if (!Array.isArray(levels) || !levels.length) throw new Error(hint);
  hint = 'Check level assets and registered behaviors. Run srijika check.';
  const { prepare } = await import('./features/trail/prepare.js');
  await prepare(levels);
  hint = 'The game could not start. Check the browser console.';
  new Phaser.Game({
    type: Phaser.CANVAS, width: 600, height: 360, parent: 'stage',
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    backgroundColor: '#101b30', banner: false,
    scene: new Trail(levels)
  });
} catch (error) {
  console.error(error);
  document.querySelector('#status').textContent = hint;
  for (const control of document.querySelectorAll('button, select')) control.disabled = true;
}`,
  'public/src/features/trail/rules.js': `const directions = { ArrowLeft: -1, ArrowUp: -5, ArrowDown: 5, ArrowRight: 1 };

export function move(state, key) {
  const target = state.cell + directions[key];
  if (!Number.isInteger(target) || target < 0 || target >= 15) return;
  if (Math.abs(target % 5 - state.cell % 5) > 1 || state.level.walls.includes(target)) return;
  state.cell = target;
  state.lights.delete(target);
  state.moves++;
}

export function message(state) {
  const left = state.lights.size;
  const goal = left ? 'Lights left ' + left : 'Reach the mint gate';
  return goal + ' · Tile ' + (state.cell + 1) + ' · Moves ' + state.moves;
}`,
  'public/src/features/trail/board.js': `export function draw(scene) {
  const brush = scene.brush.clear();
  for (let i = 0; i < 15; i++) {
    const x = (i % 5) * 120 + 60, y = Math.floor(i / 5) * 120 + 60;
    const wall = scene.level.walls.includes(i);
    brush.fillStyle(wall ? 0x101b30 : 0x22334e).fillRoundedRect(x-54,y-54,108,108,18);
    if (wall) {
      brush.lineStyle(4,0x3b4b65).lineBetween(x-10,y-10,x+10,y+10);
      brush.lineBetween(x-10,y+10,x+10,y-10);
    }
    if (i === scene.level.goal) {
      brush.lineStyle(6,0x68e3bd).strokeRoundedRect(x-27,y-27,54,54,12);
      brush.lineStyle(3,0x68e3bd).lineBetween(x-8,y,x+8,y);
    }
    if (scene.lights.has(i)) {
      brush.fillStyle(scene.level.style?.light ?? 0xffcb63,0.12).fillCircle(x,y,36);
      brush.fillStyle(scene.level.style?.light ?? 0xffcb63).fillPoints([{x,y:y-24},{x:x+16,y},{x,y:y+24},{x:x-16,y}],true);
    }
    if (i === scene.cell) {
      brush.fillStyle(0x86caff,0.22).fillCircle(x,y,34);
      brush.fillStyle(0x9cdeff).fillCircle(x,y,24);
      brush.fillStyle(0xffffff).fillCircle(x-6,y-7,7);
    }
  }
}`,
  'public/src/features/trail/input.js': `export function controls(scene) {
  const events = new AbortController();
  const options = { signal: events.signal };
  window.addEventListener('keydown', event => {
    if (event.target.tagName === 'SELECT' || !event.key.startsWith('Arrow')) return;
    event.preventDefault();
    scene.step(event.key);
  }, options);
  for (const button of document.querySelectorAll('[data-key]')) {
    button.addEventListener('click', () => scene.step(button.dataset.key), options);
  }
  const menu = document.querySelector('#level');
  menu.onchange = () => { menu.blur(); scene.begin(menu.value); };
  document.querySelector('#restart').addEventListener('click', () => scene.begin(menu.value), options);
  scene.events.once('shutdown', () => { events.abort(); menu.onchange = null; });
}`,
  'public/src/features/trail/progress.js': `const key = 'trail:' + location.pathname;
export function restore(levels) {
  const unlocked = new Set([levels[0].id]);
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (!Array.isArray(saved)) return unlocked;
    for (const level of levels) {
      const ids = [level.id, ...(level.legacyIds ?? [])];
      if (ids.some(id => saved.includes(id))) unlocked.add(level.id);
    }
  } catch { /* Continue in memory when storage is unavailable. */ }
  return unlocked;
}

export function unlock(scene, id) {
  scene.unlocked.add(id);
  try { localStorage.setItem(key, JSON.stringify([...scene.unlocked])); } catch {}
  const menu = document.querySelector('#level');
  menu.replaceChildren(...scene.levels.map(level => {
    const option = new Option(level.id, level.id);
    option.disabled = !scene.unlocked.has(level.id);
    return option;
  }));
  menu.value = id;
}`,
  'public/src/features/trail/scene.js': `import { controls } from './input.js';
import { move, message } from './rules.js';
import { draw } from './board.js';
import { restore, unlock } from './progress.js';
export class Trail extends Phaser.Scene {
  constructor(levels) { super('trail'); this.levels = levels; }
  create() {
    this.brush = this.add.graphics();
    this.unlocked = restore(this.levels);
    controls(this);
    this.begin(this.levels[0].id);
  }
  begin(id) {
    this.level = this.levels.find(item => item.id === id);
    this.lights = new Set(this.level.lights);
    Object.assign(this, { cell: this.level.start, moves: 0, won: false });
    unlock(this, id);
    this.step();
  }
  step(key) {
    if (this.won) return;
    if (key) move(this, key);
    draw(this);
    this.won = !this.lights.size && this.cell === this.level.goal;
    if (this.won && this.level.next) return this.begin(this.level.next);
    document.querySelector('#status').textContent = this.won ? 'Trail complete!' : message(this);
  }
}`,
};
