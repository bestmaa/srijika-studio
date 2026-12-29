import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { discloseGraph, disclosurePolicy } from '../src/disclosure.js';
import { loadProjectImpact } from '../src/backend/context.js';
import { traceImpact } from '../src/backend/impact.js';
import type { ImpactCacheStats } from '../src/backend/impact-cache.js';
import { incrementalGraph } from '../src/backend/incremental-graph.js';

async function fixture(backend = false) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'incremental-graph-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const path = (file: string) => join(root, file);
  const write = (file: string, source: string) => writeFile(path(file), source);
  if (backend) await mkdir(path('src/features'), { recursive: true });
  else await write('srijika.config.json', '{}');
  async function scan(expected: Partial<NonNullable<ImpactCacheStats['incremental']>>) {
    const stats: ImpactCacheStats[] = [];
    const onStats = (info: ImpactCacheStats) => stats.push(info);
    const { graph } = await loadProjectImpact(root, undefined, { onStats });
    const clean = await loadProjectImpact(root, undefined, { cache: 'off', onStats });
    expect(graph).toEqual(clean.graph);
    expect(stats[0]?.incremental).toMatchObject(expected);
    expect(stats[1]).toMatchObject({ mode: 'off', reused: 0 });
    expect(stats[1]?.incremental).toBeUndefined();
    return graph;
  }
  return { root, write, path, scan };
}

it('rebuilds transitive importers once across a cycle and replaces obsolete reverse links', async () => {
  const { write, scan } = await fixture();
  await write('fee.ts', "import './total'; export const fee = 1;");
  await write('total.ts', "import './fee';");
  await write('cart.ts', "import './total';");
  await write('other.ts', 'export const name = "other";');
  const first = await scan({
    reason: 'initial',
    changed: 4,
    invalidated: 0,
    rebuilt: 4,
    reused: 0,
  });
  first.edges[0]!.location.line = 900;
  const warm = await scan({
    reason: 'unchanged',
    changed: 0,
    invalidated: 0,
    rebuilt: 0,
    reused: 4,
  });
  expect(warm.edges[0]!.location.line).toBe(1);
  warm.edges[0]!.to = 'file/other.ts';
  await write('fee.ts', "import './total'; export const fee = 2;");
  const edited = await scan({
    reason: 'incremental',
    changed: 1,
    invalidated: 3,
    rebuilt: 3,
    reused: 1,
  });
  expect(() =>
    traceImpact(edited, 'file/fee.ts', 'downstream', { revision: first.revision }),
  ).toThrow(/Stale/);
  await write('cart.ts', "import './other';");
  await scan({ invalidated: 1, rebuilt: 1, reused: 3 });
  await write('total.ts', "import './fee'; export const total = 3;");
  await scan({ invalidated: 2, rebuilt: 2, reused: 2 });
});

it('rechecks missing, ambiguous and redirected imports on file set and configuration changes', async () => {
  const { path, scan, write } = await fixture();
  await write('cart.ts', "import './fee'; import '@total';");
  await scan({ reason: 'initial' });
  await write('fee.ts', 'export const fee = 2;');
  await scan({ reason: 'file-set', changed: 1, invalidated: 1, rebuilt: 2, reused: 0 });
  await write('fee.js', 'export const fee = 4;');
  const ambiguous = await scan({ reason: 'file-set', rebuilt: 3, reused: 0 });
  expect(ambiguous.nodes.some((n) => n.label === 'Ambiguous local import')).toBe(true);
  await rename(path('fee.js'), path('total.js'));
  await scan({ reason: 'file-set', changed: 2, invalidated: 3, reused: 0 });
  await rm(path('fee.ts'));
  const missing = await scan({
    reason: 'file-set',
    changed: 1,
    invalidated: 3,
    rebuilt: 2,
    reused: 0,
  });
  expect(missing.nodes.some((n) => n.label === 'Unresolved local import')).toBe(true);
  await write('tsconfig.json', '{"compilerOptions":{"paths":{"@total":["./total.js"]}}}');
  const aliased = await scan({ reason: 'configuration', changed: 0, rebuilt: 2, reused: 0 });
  expect(aliased.edges.some((e) => e.to === 'file/total.js')).toBe(true);
  await write('tsconfig.json', '{');
  await expect(loadProjectImpact(path('.'))).rejects.toThrow(/path aliases/);
  await rm(path('tsconfig.json'));
  await scan({ reason: 'configuration', rebuilt: 2, reused: 0 });
  await write('srijika.config.json', '{"version":1}');
  await scan({ reason: 'configuration', rebuilt: 2, reused: 0 });
});

it('rejoins every request when an unrelated module introduces a conflicting route', async () => {
  const { write, scan } = await fixture(true);
  await write('provider.ts', "api.get('/shop', handle);");
  await write('other.ts', "api.get('/other', handle);");
  await write('query.ts', "fetch('/shop?key=omit');");
  await write('page.ts', "import './query';");
  const first = await scan({ reason: 'initial' });
  expect(first.edges.some((e) => e.reason === 'Matches local route')).toBe(true);
  await write('provider.ts', "api.get('/store', handle);");
  await scan({ changed: 1, invalidated: 3, rebuilt: 3, reused: 1 });
  await write('provider.ts', "api.get('/shop', handle);");
  await scan({ changed: 1, invalidated: 1, rebuilt: 1, reused: 3 });
  await write('other.ts', "api.get('/shop', handle);");
  const ambiguous = await scan({ changed: 1, invalidated: 1, reused: 3 });
  expect(ambiguous.nodes.some((n) => n.label === 'Ambiguous route')).toBe(true);
  expect(JSON.stringify(ambiguous)).not.toContain('key=omit');
});

it('isolates roots, disclosure policies and observers, and clears a warm snapshot', async () => {
  const { root, write, scan } = await fixture();
  const other = await fixture();
  await write('hidden.ts', 'export {};');
  await write('client.ts', "import './hidden';");
  await other.write('client.ts', "import './hidden';");
  const first = await scan({ reason: 'initial' });
  await other.scan({ reason: 'initial', reused: 0 });
  const observed = await loadProjectImpact(root, undefined, {
    onSource(_file, _text, links) {
      if (links[0]) links[0].at.line = 42;
    },
  });
  expect(observed.graph).toEqual(first);
  await write('srijika.disclosure.json', '{"version":1,"excludePaths":["hidden.ts"]}');
  const updated = await scan({ reason: 'policy', changed: 0, invalidated: 2, reused: 0 });
  const visible = discloseGraph(updated, await disclosurePolicy(root)).graph;
  expect(visible.revision).not.toBe(first.revision);
  expect(JSON.stringify(visible)).not.toContain('hidden.ts');
  await scan({ reason: 'unchanged', reused: 2 });
  vi.stubEnv('XDG_CACHE_HOME', root);
  try {
    await loadProjectImpact(root, undefined, { cache: 'clear' });
  } finally {
    vi.unstubAllEnvs();
  }
  await scan({ reason: 'initial', reused: 0 });
  await other.scan({ reason: 'unchanged', reused: 1 });
});

it('skips publication after errors or exceeding the graph retention limits', async () => {
  const { path, scan, write, root } = await fixture();
  await write('entry.ts', 'export const id = 1;');
  await scan({ reason: 'initial' });
  await write('entry.ts', 'export const id = 2;');
  await write('srijika.connections.json', '{}');
  await expect(loadProjectImpact(root)).rejects.toThrow(/connections manifest/);
  await rm(path('srijika.connections.json'));
  await scan({ reason: 'incremental', changed: 1, rebuilt: 1 });
  const index = incrementalGraph(undefined, '', '', new Map([['entry.ts', 'hash']]), 16385);
  index.read('entry.ts', () => ({ nodes: [], edges: [], routes: [], requests: [] }));
  expect(index.stats).toMatchObject({ reason: 'capacity', rebuilt: 1, reused: 0 });
  expect(index.snapshot()).toBeUndefined();
});
