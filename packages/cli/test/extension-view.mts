import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import type * as ViewAPI from '../../developer-engine/src/extension-view.js';
import type * as ViewHost from '../../developer-engine/src/extension-view-host.js';
import type {
  InspectionGraph,
  InspectionSelection,
} from '../../developer-engine/src/extension-view.js';

const entry = '@srijika/cli/extension-view';
const adapter = (await import(entry)) as typeof ViewAPI;
const host = (await import(entry + '-host')) as typeof ViewHost;
const moduleSource = await readFile(new URL('../dist/extension-view.mjs', import.meta.url));
const url = 'data:text/javascript;base64,' + moduleSource.toString('base64');
const id = 'hall-0::scene/hall/entity/lamp-0';
const owner = 'hall-0/public/src/features/lamps/view.js';
const selection = (graph: InspectionGraph) => adapter.selectInspection(graph, { id });
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const root = await realpath(await mkdtemp(join(tmpdir(), 'view-fixture-')));

async function fixture() {
  const apps = Array.from({ length: 4 }, (_, i) => ({
    id: 'hall-' + i,
    root: 'hall-' + i,
    kind: 'browser',
  }));
  await writeFile(join(root, 'srijika.workspace.json'), JSON.stringify({ version: 3, apps }));
  for (const app of apps) {
    const local = join(root, app.root);
    const source = 'public/src/features/lamps/view.js';
    await mkdir(join(local, 'public/src/features/lamps'), { recursive: true });
    await writeFile(join(local, 'srijika.browser.json'), '{"version":1}');
    await writeFile(
      join(local, 'public/index.html'),
      '<script type="module" src="./src/main.js"></script>',
    );
    await writeFile(join(local, 'public/src/main.js'), "import './features/lamps/view.js';");
    await writeFile(join(local, source), 'export const lamps=512;');
    await writeFile(
      join(local, 'srijika.scene.json'),
      JSON.stringify(
        {
          version: 1,
          id: 'hall',
          entities: Array.from({ length: 512 }, (_, i) => ({
            id: 'lamp-' + i,
            owner: source,
            refs: [{ kind: 'mesh', id: 'panel-' + (i >> 1) }],
          })),
          assets: Array.from({ length: 256 }, (_, i) => ({ kind: 'mesh', id: 'panel-' + i })),
        },
        null,
        2,
      ),
    );
  }
}

async function benchmark() {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
    await page.setContent('<main><h1></h1><p></p><ul></ul></main>');
    const render = (data: InspectionSelection) =>
      page.evaluate(
        async ({ url, data }) => {
          const sdk = (await import(url)) as typeof ViewAPI;
          const status = await sdk.presentInspection(data, {
            show(view) {
              if (!Object.isFrozen(view.selected!.location))
                throw new Error('Mutable source span.');
              document.querySelector('h1')!.textContent = view.selected!.label;
              document.querySelector('p')!.textContent = view.selected!.owner;
              document.querySelector('ul')!.replaceChildren(
                ...view.assets.map((asset) => {
                  const item = document.createElement('li');
                  item.textContent = asset;
                  return item;
                }),
              );
            },
          });
          await new Promise<void>((done) => requestAnimationFrame(() => done()));
          return {
            status,
            owner: document.querySelector('p')!.textContent,
            asset: document.querySelector('li')!.textContent,
          };
        },
        { url, data },
      );
    const start = performance.now();
    const graph = await host.loadInspectionGraph(root);
    const loaded = performance.now();
    const data = selection(graph);
    const projected = performance.now();
    const first = await render(data);
    const painted = performance.now();
    assert.equal(first.status, 'shown');
    assert.equal(first.owner, owner);
    assert.equal(first.asset, 'hall-0::scene/hall/mesh/panel-0');
    assert.ok(bytes(data) <= 32768);
    assert.equal(await page.getByRole('heading').innerText(), 'entity lamp-0');
    let custom: unknown;
    assert.equal(
      await adapter.presentInspection(data, {
        show(view) {
          custom = { status: 'shown', owner: view.selected?.owner, asset: view.assets[0] };
        },
      }),
      'shown',
    );
    assert.deepEqual(custom, first);
    const times = [];
    for (let i = 0; i < 11; i++) {
      const started = performance.now();
      const result = await render(selection(graph));
      times.push(performance.now() - started);
      assert.deepEqual(result, first);
    }
    times.sort((a, b) => a - b);
    console.log({
      browser: browser.version(),
      node: process.version,
      nodes: graph.nodes.length,
      edges: graph.edges.length,
      graphBytes: bytes(graph),
      selectionBytes: bytes(data),
      moduleBytes: moduleSource.byteLength,
      loadMs: loaded - start,
      selectMs: projected - loaded,
      firstUsefulMs: painted - start,
      repeatMedianMs: times[5],
      repeatMaxMs: times[10],
    });
  } finally {
    await browser.close();
  }
}
try {
  await fixture();
  await benchmark();
} finally {
  await rm(root, { recursive: true, force: true });
}
