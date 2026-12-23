import {
  srijikaMarkUri,
  starterProfile,
  vendorFiles,
  type BrowserTemplate as Template,
} from '@srijika/developer-engine';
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
  document.querySelector('#status').hidden = true;
}`,
  'public/src/features/sculpture/view.js': `import * as THREE from 'three';
import { orbit } from './orbit.js';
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
  const render = () => renderer.render(scene, camera);
  const stop = animate(host, renderer, mesh, render);
  const detach = orbit(camera, renderer.domElement, render);
  return () => {
    stop(); detach();
    mesh.geometry.dispose();
    mesh.material.dispose();
    renderer.dispose(); renderer.forceContextLoss();
    renderer.domElement.remove();
  };
}`,
  'public/src/features/sculpture/orbit.js': `export function orbit(camera, canvas, render) {
  const button = document.querySelector('#orbit');
  let controls, closed = false;
  function clear() {
    controls?.removeEventListener('change', render);
    controls?.dispose();
    controls = undefined;
    button.textContent = 'Enable orbit';
    button.setAttribute('aria-pressed', 'false');
  }
  button.onclick = async () => {
    if (controls) return clear();
    button.disabled = true;
    try {
      const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
      if (closed) return;
      controls = new OrbitControls(camera, canvas);
      controls.addEventListener('change', render);
      button.textContent = 'Disable orbit';
      button.setAttribute('aria-pressed', 'true');
    } catch {
      button.textContent = 'Retry orbit';
    } finally { if (!closed) button.disabled = false; }
  };
  return () => { closed = true; clear(); button.disabled = false; button.onclick = null; };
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
const button = document.querySelector('button');
const output = document.querySelector('output');
if (!button || !output) throw new Error('Missing lantern controls.');
const stop = lantern(button, output);
addEventListener('pagehide', event => { if (!event.persisted) stop(); });`,
  'public/src/features/lantern/lantern.js': `/**
 * @param {HTMLButtonElement} button
 * @param {HTMLOutputElement} output
 */
export function lantern(button, output) {
  const controller = new AbortController();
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
  }, { signal: controller.signal });
  return () => controller.abort();
}`,
  'public/src/shared/items/list.js': `/**
 * @param {string} url
 * @param {AbortSignal} signal
 * @returns {Promise<unknown[]>}
 */
export async function listItems(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('Items unavailable: HTTP ' + response.status);
  const payload = await response.json();
  if (!Array.isArray(payload?.data)) throw new Error('Expected a list response.');
  return payload.data;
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

export function browserFiles(kind: Template, bundled = false) {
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
      ? '<div id="stage"></div><p id="status"><button type="button">Pause</button> <button id="orbit" type="button" aria-pressed="false">Enable orbit</button></p>'
      : '<output>·</output><button type="button">Add a light</button>';
  const files: Record<string, string> = {
    'srijika.browser.json': JSON.stringify(
      { ...starterProfile(kind), ...(bundled ? { bundle: true } : {}) },
      null,
      2,
    ),
    'public/index.html': `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="icon" type="image/svg+xml" href="${srijikaMarkUri}">
<link rel="stylesheet" href="./style.css">
</head>
<body>
<main>
<small>${kind.toUpperCase()} / ${game ? 'PUZZLE' : three ? 'SCENE' : 'BROWSER'}</small>
<h1>${title}</h1>
<p>${intro}</p>
${panel}
</main>
${three ? '<script type="importmap">{"imports":{"three":"./vendor/three.module.min.js","three/addons/controls/OrbitControls.js":"./vendor/OrbitControls.js"}}</script>' : ''}${game ? '<script src="./vendor/phaser.min.js"></script>' : ''}
<script type="module" src="./src/main.js"></script>
</body>
</html>`,
    'public/style.css': style,
    '.gitignore': 'node_modules/\npublic/vendor/' + (bundled ? '\ndist/' : ''),
    'README.md':
      '# ' +
      title +
      '\n\n' +
      (kind === 'vanilla'
        ? 'No installation required.'
        : 'Run `npm install` and `npm run vendor` to copy the pinned engine and license.') +
      '\n\nServe only `public/` over HTTP. For example, run `python3 -m http.server 8080 --bind 127.0.0.1 --directory public`.\n\nRun `srijika check .` before publishing. Each authored script has a 28-line limit. Put behavior in public/src/features/<name>/ or public/src/shared/<name>/.\n' +
      (bundled
        ? '\nRun `npm install` then `npm run build` to bundle a production copy into `dist/`. Publish that directory instead of `public/` for a bundled deployment.\n'
        : '') +
      (kind === 'vanilla'
        ? '\nOptional list adapter: import `listItems` from `./shared/items/list.js` in `public/src/main.js`. Pass the list URL and an AbortSignal. The default page makes no API calls.\n'
        : '') +
      (game
        ? '\nEdit public/levels.json or run `srijika add level dusk --dry-run` first. Tiles run from 0 to 14 in rows of five.\n'
        : ''),
    ...(game ? gameFiles : three ? threeFiles : vanillaFiles),
  };
  if (kind !== 'vanilla' || bundled) {
    files['package.json'] = JSON.stringify(
      {
        private: true,
        type: 'module',
        scripts: {
          ...(kind !== 'vanilla' ? { vendor: 'node tools/vendor.mjs' } : {}),
          ...(bundled ? { build: 'node tools/build.mjs' } : {}),
        },
        ...(bundled ? { devDependencies: { esbuild: '0.28.2' } } : {}),
        ...(kind !== 'vanilla'
          ? { dependencies: game ? { phaser: '3.90.0' } : { three: '0.180.0' } }
          : {}),
      },
      null,
      2,
    );
    if (bundled)
      files['tools/build.mjs'] = `import { cp, readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
${kind !== 'vanilla' ? "import './vendor.mjs';" : ''}
await cp('public', 'dist', {
  recursive: true,
  filter: file => !/\\.m?js$/i.test(file) || file.endsWith('phaser.min.js')
});
${
  three
    ? `const html = await readFile('public/index.html', 'utf8');
await writeFile('dist/index.html', html.replace(/<script type="importmap">.*?<\\/script>/, ''));
`
    : ''
}await build({
  entryPoints: ['public/src/main.js'],
  outdir: 'dist/src',
  bundle: true,
  splitting: true,
  platform: 'browser',
  target: 'es2022',
  format: 'esm',
  minify: true,
  legalComments: 'linked'
});`;
    if (kind !== 'vanilla')
      files['tools/vendor.mjs'] = `import { copyFile, mkdir } from 'node:fs/promises';
import { basename } from 'node:path';

await mkdir('public/vendor', { recursive: true });
for (const file of ${JSON.stringify(vendorFiles[kind])}) {
  await copyFile('node_modules/' + file, 'public/vendor/' + basename(file));
}`;
  }
  return files;
}
