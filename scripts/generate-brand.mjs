import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const fromPortal = createRequire(resolve(root, 'apps/portal/package.json'));
const sharp = fromPortal('sharp');
const icons = resolve(root, 'apps/studio/src-tauri/icons');
const source = resolve(icons, 'icon.svg');
const mark = (await readFile(source, 'utf8')).replace(/>\s+</g, '><').trim();
const navy = mark.match(/<rect[^>]+fill="(#[a-f0-9]+)"/i)[1];
const editor = resolve(root, 'apps/vscode-srijika/media');
const png = (size) => sharp(Buffer.from(mark), { density: 1152 }).resize(size, size).png();
execFileSync(
  process.execPath,
  [
    resolve(root, 'apps/studio/node_modules/@tauri-apps/cli/tauri.js'),
    'icon',
    source,
    '--output',
    icons,
    '--ios-color',
    navy,
  ],
  { cwd: resolve(root, 'apps/studio'), stdio: 'inherit' },
);
await copyFile(resolve(icons, '128x128@2x.png'), resolve(editor, 'srijika-icon.png'));
await copyFile(
  resolve(icons, 'ios/AppIcon-512@2x.png'),
  resolve(root, 'packages/native/templates/srijika.png'),
);
await png(180).toFile(resolve(root, 'apps/portal/public/apple-touch-icon.png'));
await writeFile(
  resolve(root, 'packages/project-scaffold/src/brand.ts'),
  [
    '// Run pnpm brand:generate after editing the source icon.',
    'export const srijikaMark =',
    "  '" + mark + "';",
    "export const srijikaMarkUri = 'data:image/svg+xml,' + encodeURIComponent(srijikaMark);",
    '',
  ].join('\n'),
);

// Installers require uncompressed, bottom-up BGR bitmaps with padded rows.
async function installer(name, width, height, sidebar) {
  const image = sidebar
    ? '<rect width="164" height="314" fill="' +
      navy +
      '"/>' +
      '<path d="M0 250L164 176V212L0 286Z" fill="#272964"/>' +
      '<path d="M0 260L164 328M0 295L164 223" fill="none" stroke="#7bd8ff" stroke-width="1"/>' +
      '<path d="M0 314L164 240V314Z" fill="#111b4e"/>' +
      logo(16, 32, 132)
    : logo(width - 58, 5, 48);
  const pixels = await sharp(
    svg(width, height, '<rect width="100%" height="100%" fill="#fff"/>' + image),
  )
    .removeAlpha()
    .raw()
    .toBuffer();
  const stride = (width * 3 + 3) & ~3;
  const bmp = Buffer.alloc(54 + stride * height);
  bmp.write('BM');
  bmp.writeUInt32LE(bmp.length, 2);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeUInt32LE(width, 18);
  bmp.writeUInt32LE(height, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  bmp.writeUInt32LE(stride * height, 34);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = 3 * (y * width + x);
      const to = 54 + (height - y - 1) * stride + 3 * x;
      bmp.writeUIntLE(pixels.readUIntBE(from, 3), to, 3);
    }
  }
  await writeFile(resolve(icons, 'setup-' + name + '.bmp'), bmp);
}

function svg(width, height, body) {
  return Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      width +
      '" height="' +
      height +
      '">' +
      body +
      '</svg>',
  );
}
function logo(x, y, size) {
  return mark.replace(
    '<svg ',
    '<svg x="' + x + '" y="' + y + '" width="' + size + '" height="' + size + '" ',
  );
}

await installer('header', 150, 57, false);
await installer('sidebar', 164, 314, true);
await installer('banner', 493, 58, false);
await installer('dialog', 493, 312, true);

const card = svg(
  1200,
  630,
  [
    '<defs><radialGradient id="light" cx="80%" cy="45%" r="65%"><stop stop-color="#282a68"/><stop offset="1" stop-color="#070b22"/></radialGradient></defs>',
    '<rect width="1200" height="630" fill="url(#light)"/>',
    ...Array.from({ length: 12 }, (_, i) => {
      const r = 164 + i * 27;
      return (
        '<rect x="' +
        (911 - r) +
        '" y="' +
        (315 - r) +
        '" width="' +
        2 * r +
        '" height="' +
        2 * r +
        '" rx="' +
        r * 0.44 +
        '" fill="none" stroke="#9897ff" stroke-opacity="' +
        (0.42 - i * 0.032) +
        '" transform="rotate(' +
        -i * 2 +
        ' 911 315)"/>'
      );
    }),
    logo(755, 159, 312),
    '<g font-family="DejaVu Sans, sans-serif"><text x="74" y="131" font-size="28" fill="#7bd8ff">srijika.com</text>',
    '<text x="70" y="309" font-size="76" font-weight="700" letter-spacing="-3" fill="#fff">Srijika Studio</text>',
    '<text x="74" y="378" font-size="34" fill="#ccd3f0">Code-first development</text></g>',
    '<path d="M74 510H138" stroke="#00e2cb" stroke-width="7"/>',
  ].join(''),
);
await sharp(card).png().toFile(resolve(root, 'apps/portal/public/srijika-social.png'));

// The CDN caches images independently of the HTML that references them.
async function imageUrl(path, file = resolve(root, 'apps/portal/public', path)) {
  const revision = createHash('sha256')
    .update(await readFile(file))
    .digest('hex')
    .slice(0, 16);
  return '/' + path + '?v=' + revision;
}

const brand = {
  icon: await imageUrl('favicon.png', resolve(icons, 'icon.png')),
  touch: await imageUrl('apple-touch-icon.png'),
  social: 'https://srijika.com' + (await imageUrl('srijika-social.png')),
};
await writeFile(resolve(root, 'apps/portal/src/brand.json'), JSON.stringify(brand, null, 2) + '\n');
