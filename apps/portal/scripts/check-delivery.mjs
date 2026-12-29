import assert from 'node:assert/strict';

const port = Number(globalThis.process.argv[2]);
assert(Number.isInteger(port) && port > 0 && port < 65536, 'Pass the local portal port');

/** @param {string} path */
async function get(path, status = 200) {
  const response = await globalThis.fetch('http://127.0.0.1:' + port + path, {
    redirect: 'error',
    headers: { 'Accept-Encoding': 'gzip' },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, status, path);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff', path);
  assert.match(response.headers.get('strict-transport-security') ?? '', /max-age=\d+/u, path);
  return response;
}

for (const path of [
  '/',
  '/game-studio/',
  '/docs/backend/',
  '/reference/backend_paths/index.html',
]) {
  const page = await get(path);
  const font = path === '/' || path === '/game-studio/';
  assert.equal(page.headers.get('content-encoding'), 'gzip', path);
  assert.match(page.headers.get('vary') ?? '', /Accept-Encoding/iu, path);
  const link = page.headers.get('link') ?? '';
  const pattern = font
    ? /^<(\/_astro\/dm-sans\.[\w-]+\.woff2)>; rel=preload; as=font; crossorigin$/u
    : /^<(\/_astro\/common\.[\w-]+\.css)>; rel=preload; as=style$/u;
  const url = pattern.exec(link)?.[1];
  assert(url, path + ' has an invalid preload');
  assert((await page.text()).includes('href="' + url + '"'), path + ' has a stale preload');
  const asset = await get(url);
  assert.equal(asset.headers.get('link'), null, url);
  assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable', url);
  assert.match(
    asset.headers.get('content-type') ?? '',
    font ? /^font\/woff2/u : /^text\/css/u,
    url,
  );
  await asset.body.cancel();
}

for (const path of ['/healthz', '/favicon.png', '/_astro/missing.123456.css']) {
  const page = await get(path, path.includes('missing') ? 404 : 200);
  assert.equal(page.headers.get('link'), null, path);
  assert.doesNotMatch(page.headers.get('cache-control') ?? '', /immutable/u, path);
  await page.body.cancel();
}
globalThis.console.log(
  'Verified compressed pages, matching preloads, cache policies and asset headers.',
);
