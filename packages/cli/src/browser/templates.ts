import { gameFiles, gamePanel } from './phaser.js';

const threeFiles = {
  'public/src/main.js': `const host = document.querySelector('#stage');
let hint = 'Scene modules missing. Run npm install and npm run vendor, then reload.';
try {
  const { mount } = await import('./features/sculpture/view.js');
  hint = 'This scene needs a WebGL 2 browser.';
  const dispose = mount(host);
  addEventListener('pagehide', dispose, { once: true });
  addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
} catch (error) {
  console.error(error);
  host.textContent = hint;
  document.querySelector('button').hidden = true;
}`,
  'public/src/features/sculpture/view.js': `import * as THREE from '../../../vendor/three.module.min.js';
import { animate } from './motion.js';

export function mount(host) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 5 / 3, 0.1, 30);
  camera.position.z = 5;
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setClearColor(0x101b30);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  host.append(renderer.domElement);
  const mesh = new THREE.Mesh(new THREE.TorusKnotGeometry(0.93, 0.24, 144, 20),
    new THREE.MeshStandardMaterial({ color: 0x67d9bf, roughness: 0.28 }));
  const light = new THREE.DirectionalLight(0xfff1ce, 3);
  light.position.set(3, 4, 5);
  scene.add(mesh, light, new THREE.HemisphereLight(0xaaccff, 0x7962e0, 1.8));
  const stop = animate(host, renderer, mesh, () => renderer.render(scene, camera));
  return () => {
    stop();
    mesh.geometry.dispose();
    mesh.material.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  };
}`,
  'public/src/features/sculpture/motion.js': `export function animate(host, renderer, mesh, render) {
  const button = document.querySelector('button');
  let paused = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let last = 0;
  function frame(time) {
    mesh.rotation.y += Math.min(50, time - last) * 0.0006;
    last = time;
    render();
  }
  function sync() {
    button.textContent = paused ? 'Rotate' : 'Pause';
    renderer.setAnimationLoop(paused || document.hidden ? null : frame);
  }
  const observer = new ResizeObserver(() => {
    renderer.setSize(host.clientWidth, host.clientHeight);
    render();
  });
  observer.observe(host);
  button.onclick = () => { paused = !paused; sync(); };
  document.addEventListener('visibilitychange', sync);
  sync();
  return () => {
    observer.disconnect();
    button.onclick = null;
    renderer.setAnimationLoop(null);
    document.removeEventListener('visibilitychange', sync);
  };
}`,
};

const vanillaFiles = {
  'public/src/main.js': `import { lantern } from './features/lantern/lantern.js';
lantern(document.querySelector('button'), document.querySelector('output'));`,
  'public/src/features/lantern/lantern.js': `export function lantern(button, output) {
  let count = 0;
  button.addEventListener('click', () => {
    count++;
    output.value = '✦'.repeat(count);
    if (count === 5) {
      button.textContent = 'Start over';
    } else if (count === 6) {
      count = 0;
      output.value = '·';
      button.textContent = 'Add a light';
    }
  });
}`,
};

const style = `* { box-sizing: border-box; }
body { margin: 0; background: radial-gradient(ellipse at top, #23334d, #0a1221 70%);
  min-height: 100svh; color: #f2f7ff; font: 16px/1.5 system-ui, sans-serif; }
main { margin: auto; width: min(92%, 590px, 94svh); padding: clamp(12px,5svh,48px) 0; }
h1 { font-size: clamp(32px,6vw,50px); margin: 6px 0; letter-spacing: -.04em; }
p { color: #c1cfe4; margin: 0 0 18px; }
small { color: #75e0be; font-weight: 700; letter-spacing: .18em; }
#stage,output { display: grid; place-items: center; aspect-ratio: 5 / 3; width:100%;
  border-radius: 20px; overflow: hidden; background: #101b30; outline: 1px solid #37506e; }
canvas { display: block; }
output { font-size: clamp(36px, 8vw, 64px); color: #ffcb63; margin-bottom: 18px; }
.toolbar,nav { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom:16px; }
nav { justify-content: center; }
button,select { border-radius: 12px; padding: 10px 15px; min-height:46px; font: inherit; font-weight: 600;
  background: #263952; border:1px solid #415670; color: #f2f7ff; cursor: pointer; }
select { margin-left: 6px; max-width: 36vw; text-transform: capitalize; }
button:hover,button:focus-visible { background: #8de2cc; color: #0a2130; }
nav button { font-size:22px; flex:1; max-width:80px; touch-action:manipulation; }
#status { text-align:center; margin: 16px auto; color:#98e4cf; }
@media(min-width:600px) and (max-height:810px) {
  main { padding: 10px 0; width: min(90%,590px,calc(150svh - 480px)); }
  h1 { font-size:30px; margin: 0; } p,.toolbar,#status { margin: 4px auto 10px; }
  nav { margin-bottom:0; }
}
@media(max-height:590px) and (orientation:landscape) {
  main { display:grid; width:95%; padding: 8px 0; grid-template-columns:1fr 1fr; gap:6px 20px; }
  #stage { grid-area:1/2/7/3; align-self:center; }
  main>*,main #status,main .toolbar { margin:0; } small {display:none;} nav button {padding:4px;}
}`;

export const vendorFiles = {
  vanilla: [],
  phaser: ['phaser/dist/phaser.min.js', 'phaser/LICENSE.md'],
  three: ['three/build/three.module.min.js', 'three/build/three.core.min.js', 'three/LICENSE'],
};

export type Template = keyof typeof vendorFiles;

export function templateName(value: unknown): Template {
  if (value === 'vanilla' || value === 'three' || value === 'phaser') return value;
  throw new Error('Expected a vanilla, three or phaser browser template.');
}

const pinned: Record<string, string> = {
  'phaser.min.js': 'e92ddef111ba42e92d316979c732311757093688ea1810591cb7aa2858eba7a7',
  'three.core.min.js': '61ba0df005b05991361d040d8ff670e1aadfd0ce7aeebd1fdb0725957a8957de',
  'three.module.min.js': 'e2b5ee6bccd38fd6d8a2428546b83c5f2426d84b152ef82be8055556e3b40eb6',
};
export function starterProfile(kind: Template) {
  const vendor = Object.fromEntries(
    vendorFiles[kind]
      .filter((file) => file.endsWith('.js'))
      .map((file) => {
        const name = file.split('/').at(-1) ?? '';
        return ['public/vendor/' + name, pinned[name]];
      }),
  );
  return {
    version: 1,
    ...(kind === 'phaser' ? { levels: 'grid-v1' } : {}),
    ...(Object.keys(vendor).length ? { vendor } : {}),
  };
}

export function browserFiles(kind: Template) {
  const game = kind === 'phaser';
  const three = kind === 'three';
  const title = game ? 'Lumen Trail' : three ? 'Orbit Study' : 'Night Lights';
  const intro = game
    ? 'Move the blue orb with the arrows. Collect every gold light and reach the mint gate.'
    : three
      ? 'An interactive Three.js sculpture.'
      : 'Light five stars using plain browser JavaScript.';
  const panel = game
    ? gamePanel
    : three
      ? '<div id="stage"></div><p id="status"><button type="button">Pause</button></p>'
      : '<output>·</output><button type="button">Add a light</button>';
  const files: Record<string, string> = {
    'srijika.browser.json': JSON.stringify(starterProfile(kind), null, 2),
    'public/index.html': `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="stylesheet" href="./style.css">
</head>
<body>
<main>
<small>${kind.toUpperCase()} / ${game ? 'PUZZLE' : three ? 'SCENE' : 'BROWSER'}</small>
<h1>${title}</h1>
<p>${intro}</p>
${panel}
</main>
${game ? '<script src="./vendor/phaser.min.js"></script>' : ''}
<script type="module" src="./src/main.js"></script>
</body>
</html>`,
    'public/style.css': style,
    '.gitignore': 'node_modules/\npublic/vendor/',
    'README.md':
      '# ' +
      title +
      '\n\n' +
      (kind === 'vanilla'
        ? 'No installation required.'
        : 'Run `npm install` and `npm run vendor` to copy the pinned engine and license.') +
      '\n\nServe only `public/` over HTTP. For example, run `python3 -m http.server 8080 --bind 127.0.0.1 --directory public`.\n\nRun `srijika check .` before publishing. Each authored script has a 28-line limit. Put behavior in public/src/features/<name>/ or public/src/shared/<name>/.\n' +
      (game
        ? '\nEdit public/levels.json or run `srijika add level dusk --dry-run` first. Tiles run from 0 to 14 in rows of five.\n'
        : ''),
    ...(game ? gameFiles : three ? threeFiles : vanillaFiles),
  };
  if (kind !== 'vanilla') {
    files['package.json'] = JSON.stringify(
      {
        private: true,
        type: 'module',
        scripts: { vendor: 'node tools/vendor.mjs' },
        dependencies: game ? { phaser: '3.90.0' } : { three: '0.180.0' },
      },
      null,
      2,
    );
    files['tools/vendor.mjs'] = `import { copyFile, mkdir } from 'node:fs/promises';
import { basename } from 'node:path';

await mkdir('public/vendor', { recursive: true });
for (const file of ${JSON.stringify(vendorFiles[kind])}) {
  await copyFile('node_modules/' + file, 'public/vendor/' + basename(file));
}`;
  }
  return files;
}
