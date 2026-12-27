import assert from 'node:assert/strict';

const port = Number(process.argv[2]);
assert(Number.isInteger(port) && port > 0 && port < 65536, 'Pass the local portal port');

async function headers(path: string, status = 200) {
  const response = await fetch('http://127.0.0.1:' + port + path, {
    method: 'HEAD',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, status, path);
  return response.headers;
}

const directive = /(?:^|,)\s*no-transform\s*(?:,|$)/iu;
for (const path of ['/docs/backend/', '/reference/backend_paths/']) {
  for (const suffix of ['', 'index.html']) {
    const page = await headers(path + suffix);
    assert.match(page.get('cache-control') ?? '', directive, path + suffix);
    assert.equal(page.get('x-content-type-options'), 'nosniff');
    assert.match(page.get('strict-transport-security') ?? '', /max-age=\d+/u);
  }
}

for (const path of [
  '/',
  '/game-studio/',
  '/healthz',
  '/schemas/srijika-workspace-v1.schema.json',
  '/favicon.png',
]) {
  const cache = (await headers(path)).get('cache-control') ?? '';
  assert.doesNotMatch(cache, directive, path);
  if (path !== '/healthz') {
    assert.match(cache, /\bno-cache\b/iu, path);
    assert.doesNotMatch(cache, /\bimmutable\b/iu, path);
  }
}

for (const [path, links] of [
  ['/', ['/game-studio/']],
  ['/game-studio/', ['https://play.srijika.com/lumen-vale/', 'https://play.srijika.com/']],
] as const) {
  const page = await fetch('http://127.0.0.1:' + port + path, {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  const html = await page.text();
  for (const href of links) {
    assert(html.includes(`href="${href}"`), `Missing ${href} on ${path}`);
  }
}

const docs = await fetch('http://127.0.0.1:' + port + '/docs/', {
  redirect: 'error',
  signal: AbortSignal.timeout(5000),
});
assert.equal(docs.status, 200);
const stylesheet = /href="(\/_astro\/[\w.-]+\.[\w-]+\.css)"/u.exec(await docs.text())?.[1];
assert(stylesheet, 'Expected a fingerprinted stylesheet on the documentation page');
const css = await headers(stylesheet);
assert.match(css.get('content-type') ?? '', /^text\/css\b/iu);
const policy = css.get('cache-control') ?? '';
assert.match(policy, /\bimmutable\b/iu);
assert.doesNotMatch(policy, /\bno-cache\b/iu);

await headers('/docs/missing-guide/', 404);
console.log('Verified guide headers, static assets, health and missing pages.');
