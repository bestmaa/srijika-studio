import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const host = 'https://srijika.com';
const output = resolve('apps/portal/dist');
const [mode, ...extra] = process.argv.slice(2);
assert(
  (mode === undefined || mode === 'candidate') && !extra.length,
  'Expected candidate or no arguments',
);
const localOnly = mode === 'candidate';
const pages = [
  '/docs/',
  '/docs/context/',
  '/docs/product-status/',
  '/docs/modules/',
  '/reference/tasks/',
  '/reference/feature-recipes/',
  '/reference/context/',
  '/reference/strict-workspaces/',
  '/reference/workspace-discovery/',
  '/reference/affected-tests/',
  '/docs/backend/',
  '/docs/code-first-plan/',
  '/docs/vscode/',
  '/docs/studio-bridge/',
  '/reference/studio_plugin_architecture/',
  '/reference/backend_release/',
  '/reference/backend_paths/',
  '/reference/backend_upgrade/',
  '/reference/backend_native_quickstart/',
  '/reference/backend_framework_choice/',
  '/reference/backend_restaurant/',
  '/reference/backend_benchmarks/',
  '/docs/python/',
  '/reference/backend_python_adapters/',
  '/reference/backend_python_architecture/',
  '/reference/backend_python_asgi/',
  '/reference/backend_python_benchmarks/',
  '/reference/backend_python_declarations/',
  '/reference/backend_python_editor/',
  '/reference/backend_python_gateways/',
  '/reference/backend_python_identity/',
  '/reference/backend_python_impact/',
  '/reference/backend_python_mcp/',
  '/reference/backend_python_modules/',
  '/reference/backend_python_operations/',
  '/reference/backend_python_paths/',
  '/reference/backend_python_postgres/',
  '/reference/backend_python_restaurant/',
  '/reference/backend_python_roles/',
  '/reference/backend_python_service/',
  '/reference/backend_python_sqlite/',
  '/reference/backend_python_types/',
  '/reference/backend_python_workspace/',
  '/reference/backend_python_wsgi/',
];
const { version } = JSON.parse(await readFile('packages/cli/package.json', 'utf8')) as {
  version: string;
};
const release = 'https://github.com/bestmaa/srijika-studio/releases/tag/v' + version;
async function published(path: string) {
  const url = new URL(path, host);
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) });
  assert.equal(response.status, 200, url.href);
  assert.match(response.headers.get('content-type') ?? '', /^text\/html/iu);
  return response.text();
}

async function load(path: string) {
  const local = readFile(join(output, path, 'index.html'), 'utf8');
  if (localOnly) return [await local] as const;
  return Promise.all([local, published(path)]);
}

for (const home of await load('/')) {
  assert(home.includes(release), 'The homepage does not link to the expected release ' + release);
}
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.route('**/*', (r) => r.abort());
  for (const path of pages) {
    const [local, live] = await load(path);
    const matches = await page.evaluate(
      ([a, b]) => {
        function article(html: string) {
          const doc = new DOMParser().parseFromString(html, 'text/html');
          const body = doc.querySelector('.sl-markdown-content');
          const heading = doc.querySelector('h1')?.textContent?.trim();
          if (!heading || !body?.querySelector('h2')) throw Error('Missing guide article');
          const links = Array.from(body.querySelectorAll('a[href]'), (item) =>
            item.getAttribute('href'),
          );
          const text = body.textContent?.replace(/\s+/gu, ' ').trim();
          return JSON.stringify({ heading, text, links });
        }
        const expected = article(a);
        return b === undefined || expected === article(b);
      },
      [local, live] as const,
    );
    assert(matches, 'Published guide differs from the release build at ' + path);
    console.log('Verified', localOnly ? path : host + path);
  }
} finally {
  await browser.close();
}
