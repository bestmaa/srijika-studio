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

for (const path of ['/', '/healthz', '/schemas/srijika-workspace-v1.schema.json', '/favicon.png']) {
  const cache = (await headers(path)).get('cache-control') ?? '';
  assert.doesNotMatch(cache, directive, path);
  if (path === '/favicon.png') assert.match(cache, /\bimmutable\b/u);
}

await headers('/docs/missing-guide/', 404);
console.log('Verified guide headers, static assets, health and missing pages.');
