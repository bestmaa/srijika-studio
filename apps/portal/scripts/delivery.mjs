import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const output = join(root, 'dist');
const assets = await readdir(join(output, '_astro'));

/** @param {RegExp} pattern */
function asset(pattern) {
  const matches = assets.filter((name) => pattern.test(name));
  assert.equal(matches.length, 1, 'Expected exactly one matching asset for ' + pattern);
  return '/_astro/' + matches[0];
}

// Only the two allowlisted build filenames enter the configuration. Never use
// arbitrary URLs from guide content, query parameters or incoming headers.
const sans = asset(/^dm-sans\.[\w-]{5,32}\.woff2$/u);
const guide = asset(/^common\.[\w-]{5,32}\.css$/u);

for (const route of ['', 'game-studio']) {
  const html = await readFile(join(output, route, 'index.html'), 'utf8');
  assert(html.includes('href="' + sans + '"') && html.includes('url(' + sans + ')'));
  assert.doesNotMatch(html, /fonts\.(?:googleapis|gstatic)\.com|<link rel="stylesheet"/u);
}
for (const section of ['docs', 'reference']) {
  const directory = join(output, section);
  for (const path of await readdir(directory, { recursive: true })) {
    if (!path.endsWith('index.html')) continue;
    const html = await readFile(join(directory, path), 'utf8');
    assert(html.includes('href="' + guide + '"'), path);
    for (const [image] of html.matchAll(/<img [^>]*src="\/[\w-]+\.(?:png|jpe?g|webp)"[^>]*>/gu)) {
      assert.match(image, /loading="lazy"|fetchpriority="high"/u, path);
      assert.match(image, /width="\d+"/u, path);
      assert.match(image, /height="\d+"/u, path);
    }
  }
}

await writeFile(
  join(root, '.astro/portal-hints.map'),
  [
    `/index.html "<${sans}>; rel=preload; as=font; crossorigin";`,
    `/game-studio/index.html "<${sans}>; rel=preload; as=font; crossorigin";`,
    `~^/(docs|reference)/(.*/)?index[.]html$ "<${guide}>; rel=preload; as=style";`,
    '',
  ].join('\n'),
);
globalThis.console.log(
  'Verified local fonts, critical styles, deferred screenshots and public preload targets.',
);
