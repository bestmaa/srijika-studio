const trail = 'public/src/features/trail/';

const session = `import { move, message } from './rules.js';

export function start(level) {
  return { level, cell: level.start, lights: new Set(level.lights), moves: 0, won: false };
}

export function advance(state, key) {
  if (state.won) return;
  move(state, key);
  state.won = !state.lights.size && state.cell === state.level.goal;
}

export function status(state) {
  return state.won ? 'Trail complete!' : message(state);
}`;

const play = `import { start, advance, status } from './session.js';
import { controls } from './input.js';
import { restore, unlock } from './progress.js';

export function play(levels, draw) {
  const progress = { levels, unlocked: restore(levels) };
  let state;
  function show() {
    draw(state);
    document.querySelector('#status').textContent = status(state);
  }
  function begin(id) {
    const level = levels.find(item => item.id === id);
    if (!level) throw new Error('Missing level ' + id);
    state = start(level);
    unlock(progress, id);
    show();
  }
  function step(key) {
    advance(state, key);
    if (state.won && state.level.next) return begin(state.level.next);
    show();
  }
  begin(levels[0].id);
  return controls({ begin, step });
}`;

const controls = `export function controls({ begin, step }) {
  const events = new AbortController();
  const options = { signal: events.signal };
  const menu = document.querySelector('#level');
  window.addEventListener('keydown', event => {
    if (event.target === menu || !event.key.startsWith('Arrow')) return;
    event.preventDefault();
    step(event.key);
  }, options);
  for (const button of document.querySelectorAll('[data-key]')) {
    button.addEventListener('click', () => step(button.dataset.key), options);
  }
  menu.addEventListener('change', () => { menu.blur(); begin(menu.value); }, options);
  document.querySelector('#restart').addEventListener('click', () => begin(menu.value), options);
  return () => events.abort();
}`;

const tiles = `import { play } from './play.js';

export function mount(levels) {
  const stage = document.querySelector('#stage');
  const tiles = Array.from({ length: 15 }, () => document.createElement('span'));
  stage.replaceChildren(...tiles);
  stage.classList.add('tiles');
  const stop = play(levels, state => {
    const color = state.level.style?.light ?? 0xffcb63;
    stage.style.setProperty('--light', '#' + color.toString(16).padStart(6, '0'));
    tiles.forEach((tile, i) => {
      const blocked = state.level.walls.includes(i);
      tile.className = blocked ? 'wall' : i === state.level.goal ? 'gate' : '';
      tile.classList.toggle('orb', state.cell === i);
      tile.classList.toggle('light', state.lights.has(i));
      tile.textContent = blocked ? '×' : '';
    });
  });
  addEventListener('pagehide', e => { if (!e.persisted) stop(); });
}`;

const phaser = `import { play } from './play.js';
import { draw } from './board.js';

export async function mount(levels) {
  await new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.onload = resolve;
    script.onerror = reject;
    script.src = new URL('../../../vendor/phaser.min.js', import.meta.url).href;
    document.head.append(script);
  });
  class Trail extends Phaser.Scene {
    create() {
      const brush = this.add.graphics();
      const stop = play(levels, state => draw({ ...state, brush }));
      this.events.once('shutdown', stop);
    }
  }
  new Phaser.Game({
    type: Phaser.CANVAS, width: 600, height: 360, parent: 'stage',
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    backgroundColor: '#101b30', banner: false, scene: new Trail('trail')
  });
}`;

const styles = `
#stage.tiles { display:grid; grid-template-columns:repeat(5,1fr); grid-template-rows:repeat(3,1fr);
  padding:1.5%; gap:2%; place-items:stretch; }
.tiles span { display:grid; place-items:center; position:relative; background:#22334e;
  border-radius:16%; box-shadow:inset 0 1px 0 #ffffff14; }
.tiles .wall { background:#0a1426; color:#516078; font-size:clamp(20px,5vw,36px); }
.tiles .gate::before { content:""; position:absolute; width:56%; aspect-ratio:1;
  border-radius:20%; border:4px solid #68e3bd; box-shadow:0 0 24px #68e3bd30; }
.tiles .light::after { content:""; width:25%; aspect-ratio:1; transform:rotate(45deg);
  background:var(--light); box-shadow:0 0 22px var(--light); }
.tiles .orb::after { content:""; width:44%; aspect-ratio:1; border-radius:50%;
  background:radial-gradient(circle at 35% 30%,white 8%,#9cdeff 24%,#439eff 82%);
  box-shadow:0 0 0 6px #86caff30,0 0 24px #439eff66; }
`;

export function game(files: Record<string, string>, withPhaser: boolean) {
  files['public/index.html'] = files['public/index.html']!.replace(
    '<script src="./vendor/phaser.min.js"></script>',
    '',
  ).replace('PHASER / PUZZLE', 'LUMEN / PUZZLE');
  files['public/style.css'] += styles;
  files[trail + 'session.js'] = session;
  files[trail + 'play.js'] = play;
  files[trail + 'input.js'] = controls;
  files[trail + 'tiles.js'] = tiles;
  if (withPhaser) files[trail + 'scene.js'] = phaser;
  else {
    delete files[trail + 'scene.js'];
    delete files[trail + 'board.js'];
    delete files['tools/vendor.mjs'];
    delete files['package.json'];
  }
  files['public/src/main.js'] = `import { prepare } from './features/trail/prepare.js';
import { mount } from './features/trail/tiles.js';

async function start() {
  const response = await fetch('./levels.json');
  if (!response.ok) throw new Error('Missing level manifest.');
  const levels = await response.json();
  await prepare(levels);
${
  withPhaser
    ? `  if (new URLSearchParams(location.search).get('engine') === 'phaser') {
    try {
      const scene = await import('./features/trail/scene.js');
      await scene.mount(levels);
      return;
    } catch {
      document.querySelector('small').textContent = 'LOCAL TILES / CHECK VENDOR SETUP';
    }
  }
`
    : ''
}  mount(levels);
}

start().catch(() => {
  document.querySelector('#status').textContent = 'Check levels.json and local assets, then reload.';
  for (const el of document.querySelectorAll('button, select')) el.disabled = true;
});`;
}
