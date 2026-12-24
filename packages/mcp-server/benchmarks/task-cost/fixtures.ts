import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const sizes = ['small', 'large'] as const;
export type FixtureSize = (typeof sizes)[number];

export const apiRoot = 'apps/api';
export const reactRoot = 'apps/web';
export const appRoots = [apiRoot, 'apps/operations', reactRoot];
export const selector = 'menu/field/price_minor';
export const owner = 'src/features/menu';
export const declaration = owner + '/menu.resource.ts';
export const pricing = owner + '/pricing.ts';
export const pricingTest = 'test/pricing.test.mjs';
export const requestTest = 'test/request.test.mjs';
export const unrelatedTest = 'test/unrelated.test.mjs';
export const allTests = [pricingTest, requestTest, unrelatedTest];
export const reactUi = 'src/features/home/Home.ui.tsx';

function json(value: unknown) {
  return JSON.stringify(value, null, 2) + '\n';
}

export function digest(value: string | Buffer) {
  return createHash('sha256').update(value).digest('hex');
}

export function fixture(size: FixtureSize) {
  const resourceCount = size === 'small' ? 4 : 64;
  const files: Record<string, string> = {
    'package.json': json({ name: 'market-fixture', private: true, packageManager: 'pnpm@11.18.0' }),
    'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
    [apiRoot + '/package.json']: json({ name: 'market-api', private: true, type: 'module' }),
    [apiRoot + '/srijika.database.json']: json({ version: 1, driver: 'sqlite' }),
    [apiRoot + '/' + pricing]:
      "import type menu from './menu.resource.ts';\n" +
      "type Price = Record<Extract<keyof typeof menu.fields, 'price_minor'>, number>;\n" +
      'export const price = (row: Price) => row.price_minor * 2;\n',
    [apiRoot + '/' + pricingTest]:
      "import test from 'node:test';\n" +
      "import assert from 'node:assert/strict';\n" +
      "import { price } from '../src/features/menu/pricing.ts';\n" +
      "test('round trip price', () => assert.equal(price({ price_minor: 125 }), 250));\n",
    [apiRoot + '/' + requestTest]:
      "import test from 'node:test';\n" +
      "import assert from 'node:assert/strict';\n" +
      "import { createServer } from 'node:http';\n" +
      "test('loopback menu', async () => {\n" +
      '  const server = createServer((req, res) => {\n' +
      "    if (req.url !== '/api/menu') res.writeHead(404);\n" +
      "    res.end('menu');\n" +
      '  });\n' +
      "  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));\n" +
      '  try {\n' +
      '    const port = server.address().port;\n' +
      '    const response = await fetch(`http://127.0.0.1:${port}/api/menu`);\n' +
      '    assert.equal(response.status, 200);\n' +
      "    assert.equal(await response.text(), 'menu');\n" +
      '  } finally {\n' +
      '    await new Promise((done) => server.close(done));\n' +
      '  }\n' +
      '});\n',
    [apiRoot + '/' + unrelatedTest]:
      "import test from 'node:test';\nimport assert from 'node:assert/strict';\n" +
      "test('empty basket', () => assert.equal([].length, 0));\n",
  };

  for (let index = 0; index < resourceCount; index++) {
    const id = index === 0 ? 'menu' : 'item' + index;
    files[apiRoot + '/src/features/' + id + '/' + id + '.resource.ts'] =
      "export default { id: '" +
      id +
      "', fields: { id: { type: 'uuid', primary: true }, price_minor: { type: 'integer' } }, " +
      "operations: { list: { policy: 'reader' } } } as const;\n";
    if (index > 0)
      files['archives/year-' + index + '/week-1/sample.txt'] =
        'Public archive sample ' + index + '\n';
  }

  for (const folder of ['operations', 'web']) {
    const root = 'apps/' + folder;
    files[root + '/package.json'] = json({
      name: 'market-' + folder,
      private: true,
      type: 'module',
      devDependencies: { vite: '8.2.6' },
      scripts: { dev: 'vite' },
    });
    files[root + '/srijika.config.json'] = json({ sourceOfTruth: 'tsx', entry: reactUi });
    files[root + '/vite.config.ts'] = 'export default {};\n';
    files[root + '/' + reactUi] =
      'export interface HomeUIProps { title: string; }\n' +
      'export function HomeUI(props: HomeUIProps) {\n' +
      (folder === 'web'
        ? '  return <main>{props.title.toUpperCase()}</main>;\n'
        : '  return <main>{props.title}</main>;\n') +
      '}\n';
    files[root + '/src/features/home/Home.connector.tsx'] =
      "import { HomeUI } from './Home.ui';\n" +
      'export function HomeConnector() { return <HomeUI title="Market" />; }\n';
  }

  const entries = Object.entries(files).sort(([left], [right]) => (left < right ? -1 : 1));
  return {
    info: {
      revision: digest(JSON.stringify(entries)),
      resources: resourceCount,
      files: entries.length,
      bytes: entries.reduce((total, [, contents]) => total + Buffer.byteLength(contents), 0),
    },
    entries,
  };
}

export async function writeFixture(root: string, size: FixtureSize) {
  const { entries, info } = fixture(size);
  for (const [relative, contents] of entries) {
    const file = join(root, relative);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, contents);
  }
  return info;
}
