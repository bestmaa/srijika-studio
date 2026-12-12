import { mkdtemp, realpath, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { createServiceWorkspace } from '../src/backend/workspace.js';
import {
  focusImpact,
  impactMarkdown,
  loadProjectImpact,
  projectContext,
} from '../src/backend/context.js';

it('ranks callers, shared imports and contracts in revision-bound pages with a byte budget', async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'compact-context-')));
  const root = join(parent, 'shop');
  try {
    await createServiceWorkspace(root, 'sqlite', ['storefront', 'seller']);
    for (const app of ['storefront', 'seller']) {
      const directory = join(root, 'apps', app, 'app');
      await mkdir(join(directory, 'shared'));
      await writeFile(join(directory, 'shared', 'money.ts'), 'export const format=String;');
      await writeFile(
        join(directory, 'Table.tsx'),
        "import {format} from './shared/money'; export const Table=()=>fetch('/api/orders?extra=secret')",
      );
      await writeFile(join(directory, 'Table.test.ts'), "import './Table';");
    }
    const { graph } = await loadProjectImpact(root);
    const focus = focusImpact(graph, 'orders', { depth: 1 });
    const links = graph.edges.filter((e) => e.from === 'orders' || e.to === 'orders');
    const ids = new Set(links.map((e) => (e.from === 'orders' ? e.to : e.from)));
    expect(new Set(focus.items.map((hit) => hit.node.id))).toEqual(ids);
    expect(focus.depthLimited).toBe(true);
    const options = { bytes: 4096, limit: 3 };
    const compact = focusImpact(graph, 'orders', options);
    expect(await projectContext(root, 'resource:orders', options)).toEqual(compact);
    expect(compact.items).toHaveLength(3);
    expect(compact.truncated).toBe(true);
    const bytes = Buffer.byteLength(JSON.stringify(compact));
    expect(bytes).toBeLessThanOrEqual(options.bytes);
    expect(bytes).toBeLessThan(Buffer.byteLength(JSON.stringify(graph)));
    const all = focusImpact(graph, 'orders', { bytes: 90000, limit: 100 });
    expect(all.items.some((i) => i.relation === 'reuse')).toBe(true);
    expect(all.tests).toContain('file/apps/seller/app/Table.test.ts');
    expect(all.items.some((h) => h.node.kind === 'contract')).toBe(true);
    expect(JSON.stringify(all)).not.toContain('secret');
    expect(focusImpact(graph, 'route:GET /api/orders').target.kind).toBe('contract');
    expect(() => focusImpact(graph, 'route:/api/orders')).toThrow('Ambiguous');
    expect(() => focusImpact(graph, 'file:Table.tsx')).toThrow('Ambiguous');
    expect(() => focusImpact(graph, 'unknown')).toThrow('Unknown');
    expect(() => focusImpact(graph, 'orders', { bytes: 0 })).toThrow('bytes');
    const second = focusImpact(graph, 'orders', {
      ...options,
      revision: compact.revision,
      offset: compact.nextOffset!,
    });
    expect(second.items[0]).toEqual(all.items[3]);
    expect(impactMarkdown(graph)).toEqual(impactMarkdown((await loadProjectImpact(root)).graph));
    const file = join(root, 'apps/seller/app/Table.tsx');
    await writeFile(file, (await readFile(file, 'utf8')) + '\n');
    await expect(projectContext(root, 'orders', { revision: compact.revision })).rejects.toThrow(
      'Stale',
    );
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

it('resolves an owned React file by path and detects stale browser sources', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'browser-context-')));
  try {
    await mkdir(join(root, 'src'));
    await writeFile(join(root, 'srijika.config.json'), '{}');
    await writeFile(join(root, 'src/Page.tsx'), "import './usePage';");
    await writeFile(join(root, 'src/usePage.ts'), 'export const usePage=()=>0;');
    const react = await projectContext(root, 'file:src/usePage.ts');
    expect(react.items[0]?.node.kind).toBe('component');
    await rm(join(root, 'src'), { recursive: true });
    await rm(join(root, 'srijika.config.json'));
    await mkdir(join(root, 'public/src/features/light'), { recursive: true });
    await writeFile(join(root, 'srijika.browser.json'), '{"version":1}');
    await writeFile(
      join(root, 'public/index.html'),
      '<script type="module" src="./src/main.js"></script>',
    );
    await writeFile(join(root, 'public/src/main.js'), "import './features/light/bulb.js';");
    const file = join(root, 'public/src/features/light/bulb.js');
    await writeFile(file, 'export const bulb=1;');
    const js = await projectContext(root, 'bulb.js');
    expect(js.items.some((i) => i.node.id === 'file/public/index.html')).toBe(true);
    await writeFile(file, 'export const bulb=2;');
    await expect(projectContext(root, 'bulb.js', { revision: js.revision })).rejects.toThrow(
      'Stale',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('links a browser level to its test, assets and next level while keeping network details out', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'level-context-')));
  try {
    await mkdir(join(root, 'public/src'), { recursive: true });
    await mkdir(join(root, 'public/assets'));
    await mkdir(join(root, 'tests'));
    await writeFile(join(root, 'srijika.browser.json'), '{"version":1,"levels":"grid-v1"}');
    await writeFile(
      join(root, 'public/index.html'),
      '<script type="module" src="./src/main.js"></script>',
    );
    await writeFile(
      join(root, 'public/src/main.js'),
      "fetch('https://private.invalid/order');fetch('data:text/plain,private');fetch('/catalog?page=private');",
    );
    await writeFile(join(root, 'public/assets/map.json'), '{}');
    await writeFile(join(root, 'tests/harbor.test.js'), 'export const test=true;');
    const layout = { start: 0, goal: 4, lights: [1], walls: [] };
    await writeFile(
      join(root, 'public/levels.json'),
      JSON.stringify(
        [
          { ...layout, id: 'harbor', next: 'shore', assets: ['assets/map.json'] },
          { ...layout, id: 'shore', next: null },
        ],
        null,
        2,
      ),
    );
    const { graph } = await loadProjectImpact(root);
    expect(JSON.stringify(graph)).not.toContain('private');
    const page = focusImpact(graph, 'level:harbor');
    expect(page.target.location.file).toBe('public/levels.json');
    expect(page.tests).toContain('file/tests/harbor.test.js');
    expect(page.items.map((i) => i.node.id)).toEqual(
      expect.arrayContaining(['level:shore', 'file/public/assets/map.json']),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
