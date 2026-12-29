const curve = `export function point(t, angle) {
  const radius = 2 + Math.cos(3 * t);
  const x = radius * Math.cos(2 * t), z = Math.sin(3 * t);
  return [
    x * Math.cos(angle) - z * Math.sin(angle),
    radius * Math.sin(2 * t),
    x * Math.sin(angle) + z * Math.cos(angle)
  ];
}`;

const preview = `import { point } from './curve.js';

export function mount(host) {
  const canvas = document.createElement('canvas');
  canvas.width = 1000; canvas.height = 600; canvas.style.width = '100%';
  const ctx = canvas.getContext('2d');
  host.replaceChildren(canvas);
  const pause = document.querySelector('#status button');
  const orbit = document.querySelector('#orbit');
  let angle = 0, paused = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function draw() {
    ctx.clearRect(0, 0, 1000, 600);
    for (let i = 0; i < 320; i++) {
      const [x,y,z] = point(i * Math.PI / 160, angle);
      ctx.fillStyle = 'hsl(' + (168 + z * 13) + ' 70% ' + (62 + z * 6) + '%)';
      ctx.beginPath(); ctx.arc(500 + x*94, 300 + y*94, 13 + z*2, 0, 2*Math.PI); ctx.fill();
    }
    if (!paused) { angle += 0.009; frame = requestAnimationFrame(draw); }
  }
  let frame;
  function sync() { cancelAnimationFrame(frame); pause.textContent = paused ? 'Rotate' : 'Pause'; draw(); }
  pause.onclick = () => { paused = !paused; sync(); };
  orbit.textContent = 'Turn'; orbit.removeAttribute('aria-pressed');
  orbit.onclick = () => { angle += Math.PI / 6; sync(); };
  sync();
  return () => { cancelAnimationFrame(frame); pause.onclick = orbit.onclick = null; };
}`;

export function sculpture(files: Record<string, string>) {
  files['public/src/features/sculpture/curve.js'] = curve;
  files['public/src/features/sculpture/preview.js'] = preview;
  files['public/index.html'] = files['public/index.html']!.replace(
    'An interactive Three.js sculpture.',
    'Pause the knot or turn it to explore its shape.',
  );
  files['public/src/main.js'] = `import { mount } from './features/sculpture/preview.js';
const host = document.querySelector('#stage');
let dispose;
if (new URLSearchParams(location.search).get('engine') === 'three') {
  try {
    const scene = await import('./features/sculpture/view.js');
    dispose = scene.mount(host);
  } catch {
    document.querySelector('small').textContent = 'CANVAS / CHECK VENDOR SETUP AND WEBGL 2';
  }
}
if (!dispose) dispose = mount(host);
addEventListener('pagehide', dispose, { once: true });
addEventListener('pageshow', event => { if (event.persisted) location.reload(); });`;
}
