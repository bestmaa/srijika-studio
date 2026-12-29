const trail = 'public/src/features/trail/';

const marks = `export function mark(state, i) {
  const { level, lights, keys } = state;
  if (level.walls.includes(i)) return 'wall';
  if (level.goal === i) return 'gate';
  if (lights.includes(i)) {
    return level.objective === 'collect-in-order' && lights[0] !== i ? 'later' : 'light';
  }
  const item = level.entities.find(entity => entity.cell === i);
  if (!item || keys.includes(item.key) || keys.includes(item.id)) return '';
  return item.kind;
}

export function describe(level) {
  const stage = document.querySelector('#stage');
  stage.setAttribute('aria-label', level.width + ' columns by ' + level.height + ' rows');
  const hints = [];
  if (level.objective === 'collect-in-order') hints.push('Collect the bright light first.');
  if (level.mechanics.includes('keys')) hints.push('Violet keys open matching locks.');
  if (level.mechanics.includes('hazards')) hints.push('Avoid red spikes.');
  document.querySelector('#hints').textContent = hints.join(' ');
}`;

const tiles = `import { play } from './play.js';
import { describe, mark } from './marks.js';

export function mount(levels) {
  const stage = document.querySelector('#stage');
  let active, tiles;
  stage.classList.add('tiles');
  const stop = play(levels, state => {
    const { level } = state;
    if (active !== level) {
      active = level;
      describe(level);
      const color = level.style?.light ?? 0xffcb63;
      stage.style.setProperty('--light', '#' + color.toString(16).padStart(6, '0'));
      stage.style.setProperty('--cols', level.width);
      stage.style.setProperty('--rows', level.height);
      tiles = Array.from({ length: level.width * level.height }, () => document.createElement('span'));
      stage.replaceChildren(...tiles);
    }
    tiles.forEach((tile, i) => {
      tile.className = mark(state, i);
      tile.classList.toggle('orb', state.cell === i);
    });
  });
  addEventListener('pagehide', e => { if (!e.persisted) stop(); });
}`;

const symbols = `export function symbol(brush, kind, x, y, r, light) {
  if (kind === 'wall') {
    brush.lineStyle(r*.14,0x3b4b65).lineBetween(x-r*.4,y-r*.4,x+r*.4,y+r*.4);
    brush.lineBetween(x-r*.4,y+r*.4,x+r*.4,y-r*.4);
  } else if (kind === 'gate') {
    brush.lineStyle(r*.2,0x68e3bd).strokeRoundedRect(x-r,y-r,r*2,r*2,r*.4);
  } else if (kind === 'light' || kind === 'later') {
    const points = [{x,y:y-r},{x:x+r*.7,y},{x,y:y+r},{x:x-r*.7,y}];
    if (kind === 'later') brush.lineStyle(r*.1,light,.6).strokePoints(points,true);
    else brush.fillStyle(light).fillPoints(points,true);
  } else if (kind === 'key') {
    brush.lineStyle(r*.3,0xc5a1ff).strokeCircle(x-r*.45,y,r*.46);
    brush.lineBetween(x,y,x+r,y).lineBetween(x+r*.78,y,x+r*.78,y+r*.5);
  } else if (kind === 'door') {
    brush.lineStyle(r*.24,0xc5a1ff).strokeCircle(x,y-r*.36,r*.5);
    brush.fillStyle(0xc5a1ff).fillRoundedRect(x-r*.78,y-r*.2,r*1.56,r*1.16,r*.2);
  } else if (kind === 'hazard') {
    brush.fillStyle(0xff7c90).fillTriangle(x-r,y+r*.65,x,y-r,x+r,y+r*.65);
  }
}`;

const board = `import { describe, mark } from './marks.js';
import { symbol } from './symbols.js';

export function draw(state) {
  const { level, brush } = state;
  const { width, height } = level;
  const size = Math.min(600 / width, 360 / height);
  const r = size * 0.22;
  describe(level);
  brush.clear();
  for (let i = 0; i < width * height; i++) {
    const x = 300 + (i % width + .5 - width / 2) * size;
    const y = 180 + (Math.floor(i / width) + .5 - height / 2) * size;
    const kind = mark(state, i);
    brush.fillStyle(kind === 'wall' ? 0x0a1426 : 0x22334e);
    brush.fillRoundedRect(x-size*.46,y-size*.46,size*.92,size*.92,size*.14);
    symbol(brush, kind, x, y, r, level.style?.light ?? 0xffcb63);
    if (i === state.cell) {
      brush.fillStyle(0x86caff,0.22).fillCircle(x,y,r*1.3);
      brush.fillStyle(0x9cdeff).fillCircle(x,y,r*.92);
      brush.fillStyle(0xffffff).fillCircle(x-r*.24,y-r*.28,r*.28);
    }
  }
}`;

const styles = `
#stage.tiles { width:min(100%,calc(50svh * var(--cols) / var(--rows))); margin-inline:auto;
  aspect-ratio:var(--cols)/var(--rows); gap:0; padding:0;
  grid-template-columns:repeat(var(--cols),minmax(0,1fr));
  grid-template-rows:repeat(var(--rows),minmax(0,1fr)); }
.tiles span { margin:4%; container-type:size; min-width:0; min-height:0; }
.tiles .wall::before { content:'×'; font-size:42cqw; }
.tiles .gate::before { border-width:5cqw; }
.tiles .later::before { content:''; position:absolute; width:20%; aspect-ratio:1;
  border:2.5cqw solid var(--light); transform:rotate(45deg); opacity:.6; }
.tiles .key::before { content:''; position:absolute; width:17%; aspect-ratio:1; left:25%;
  border:6cqw solid #c5a1ff; border-radius:50%; }
.tiles .key::after { content:''; position:absolute; left:52%; top:47%; width:18%; height:11%;
  border-top:7cqw solid #c5a1ff; border-right:7cqw solid #c5a1ff; }
.tiles .door::before { content:''; position:absolute; width:16%; height:19%; top:24%;
  border:6cqw solid #c5a1ff; border-radius:50%; }
.tiles .door::after { content:''; position:absolute; width:42%; height:32%; top:42%;
  border-radius:12%; background:#c5a1ff; }
.tiles .hazard::before { content:''; width:48%; aspect-ratio:1; background:#ff7c90;
  clip-path:polygon(50% 0,100% 92%,0 92%); }
#hints { text-align:center; font-size:14px; }
#hints:empty { display:none; }
`;

export function gridViews(files: Record<string, string>, withPhaser: boolean) {
  files['public/index.html'] = files['public/index.html']!.replace(
    '<nav aria-label="Move">',
    '<p id="hints"></p>\n<nav aria-label="Move">',
  );
  files['public/style.css'] += styles;
  files[trail + 'marks.js'] = marks;
  files[trail + 'tiles.js'] = tiles;
  if (withPhaser) {
    files[trail + 'symbols.js'] = symbols;
    files[trail + 'board.js'] = board;
  }
}
