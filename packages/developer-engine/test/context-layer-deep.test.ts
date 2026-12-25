import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { discloseGraph, disclosurePolicy } from '../src/disclosure.js';
import { layerDeep } from '../src/backend/context-layer-deep.js';
import { ContextRequestError, readContextPath } from '../src/backend/context.js';
import {
  digest,
  sourceAt,
  type BackendImpactGraph,
  type ImpactEdge,
} from '../src/backend/impact.js';

const revision = digest('neighborhood');
const path: Awaited<ReturnType<typeof readContextPath>> = {
  version: 1,
  revision,
  origin: 'entry',
  target: 'focus',
  relation: 'uses',
  hops: [
    {
      id: 'focus',
      relation: 'uses',
      status: 'observed',
      reason: 'Previous relationship',
      location: sourceAt('src/entry.ts'),
      evidence: {
        confidence: 'inferred',
        matches: [
          { line: 1, column: 1, excerpt: [{ line: 1, column: 1, text: 'Previous excerpt' }] },
        ],
        truncated: false,
      },
    },
  ],
};

function edge(from: string, to: string, fields: Partial<ImpactEdge> = {}): ImpactEdge {
  return {
    from,
    to,
    reason: 'Imports module',
    location: sourceAt('src/' + from + '.ts'),
    ...fields,
  };
}

function graph(extra: ImpactEdge[]): BackendImpactGraph {
  const edges = [edge('entry', 'focus', { reason: 'Previous relationship' }), ...extra];
  const ids = new Set(edges.flatMap((item) => [item.from, item.to]));
  return {
    revision,
    nodes: [...ids].map((id) => ({
      id,
      kind: id.startsWith('missing') ? 'uncertain' : 'logic',
      label: id.startsWith('missing') ? 'Unresolved import' : id,
      location: sourceAt('src/' + id + '.ts'),
    })),
    edges,
  };
}

it('walks both directions through cycles and chooses one stable shortest connection per direction', () => {
  const input = graph([
    edge('focus', 'beta', { provenance: 'reviewed' }),
    edge('focus', 'alpha', { location: sourceAt('src/focus.ts', 8) }),
    edge('focus', 'alpha', { location: sourceAt('src/focus.ts', 2) }),
    edge('alpha', 'focus'),
    edge('focus', 'focus'),
    edge('beta', 'shared'),
    edge('alpha', 'shared'),
    edge('consumer', 'focus', { reason: 'Matches local route' }),
    edge('test', 'consumer'),
    edge('other', 'entry'),
  ]);
  const page = layerDeep(input, path);
  expect(page).toMatchObject({
    depth: 2,
    offset: 0,
    total: 7,
    nextOffset: null,
    truncated: false,
    depthLimited: false,
    traversalLimited: false,
    restricted: false,
    unresolved: 0,
  });
  expect(page.items.map((item) => [item.id, item.direction, item.distance, item.via])).toEqual([
    ['alpha', 'upstream', 1, 'focus'],
    ['beta', 'upstream', 1, 'focus'],
    ['alpha', 'downstream', 1, 'focus'],
    ['consumer', 'downstream', 1, 'focus'],
    ['shared', 'upstream', 2, 'alpha'],
    ['other', 'downstream', 2, 'entry'],
    ['test', 'downstream', 2, 'consumer'],
  ]);
  expect(page.items[0]).toMatchObject({
    status: 'observed',
    location: sourceAt('src/focus.ts', 2),
  });
  expect(page.items[1]?.status).toBe('declared');
  expect(page.items[3]?.status).toBe('inferred');
  expect(JSON.stringify(page)).not.toMatch(/Previous|hops|excerpt|evidence|relation/);
  expect(
    layerDeep(
      { ...input, edges: [...input.edges].reverse(), nodes: [...input.nodes].reverse() },
      path,
    ),
  ).toEqual(page);
});

it('skips the prior caller edge while discovering additional inputs behind it', () => {
  const input = graph([edge('entry', 'support')]);
  input.edges[0] = edge('focus', 'entry', { reason: 'Previous relationship' });
  const page = layerDeep(input, {
    ...path,
    relation: 'caller',
    hops: [{ ...path.hops[0]!, relation: 'caller' }],
  });
  expect(page.items).toMatchObject([
    { id: 'support', via: 'entry', direction: 'upstream', distance: 2 },
  ]);
  expect(JSON.stringify(page)).not.toContain('Previous');
  expect(layerDeep(graph([]), path)).toMatchObject({
    total: 0,
    nextOffset: null,
    truncated: false,
    items: [],
  });
});

it('distinguishes the depth frontier and unresolved evidence from additional pages', () => {
  const input = graph([
    edge('focus', 'one'),
    edge('one', 'two'),
    edge('two', 'three'),
    edge('three', 'four'),
    edge('one', 'missing-import', { location: sourceAt('src/one.ts', 6, 3) }),
  ]);
  expect(layerDeep(input, path, { depth: 1 })).toMatchObject({
    total: 1,
    depthLimited: true,
    truncated: true,
    nextOffset: null,
    unresolved: 0,
  });
  const first = layerDeep(input, path, { limit: 1 });
  expect(first).toMatchObject({ total: 3, nextOffset: 1, unresolved: 1, depthLimited: true });
  const next = layerDeep(input, path, { offset: first.nextOffset! });
  expect(next.items[0]).toMatchObject({
    id: 'missing-import',
    direction: 'upstream',
    via: 'one',
    distance: 2,
    status: 'unresolved',
    reason: 'Unresolved import',
    location: sourceAt('src/one.ts', 6, 3),
  });
  expect(next).toMatchObject({ truncated: true, nextOffset: null });
  expect(layerDeep(input, path, { depth: 4 })).toMatchObject({
    depthLimited: false,
    truncated: false,
    total: 5,
    unresolved: 1,
  });
});

it('counts only disclosed connections and rejects a stale or inaccessible selection', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'context-deep-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const input = graph([
    edge('focus', 'public'),
    edge('focus', 'missing-hidden'),
    edge('other', 'focus', { location: sourceAt('src/denied.ts') }),
    edge('focus', 'another', { reason: 'Restricted branch' }),
    edge('another', 'far'),
  ]);
  await writeFile(
    join(root, 'srijika.disclosure.json'),
    JSON.stringify({
      version: 1,
      excludePaths: ['src/denied.ts', 'src/missing-hidden.ts'],
      excludeText: ['Restricted branch'],
    }),
  );
  const visible = discloseGraph(input, await disclosurePolicy(root)).graph;
  const selected = await readContextPath(root, input, 'entry', 'focus', {
    revision: visible.revision,
  });
  const page = layerDeep(visible, selected);
  expect(page).toMatchObject({ total: 1, unresolved: 0, restricted: true, nextOffset: null });
  expect(page.items.map((item) => item.id)).toEqual(['public']);
  expect(JSON.stringify(page)).not.toMatch(
    /withheld|hidden|denied|other|another|far|Restricted branch/,
  );
  expect(() => layerDeep(visible, path)).toThrow(/revision/);
  expect(() => layerDeep(visible, { ...selected, target: 'missing-hidden' })).toThrow(
    'visible context item',
  );
});

it('paginates the same ordered rows and enforces integer option bounds', () => {
  const input = graph(Array.from({ length: 43 }, (_, i) => edge('focus', 'input-' + i)));
  expect(layerDeep(input, path).nextOffset).toBe(10);
  const first = layerDeep(input, path, { limit: 40 });
  const last = layerDeep(input, path, { limit: 40, offset: first.nextOffset! });
  expect(first).toMatchObject({ total: 43, truncated: true, nextOffset: 40 });
  expect(last).toMatchObject({ total: 43, truncated: false, nextOffset: null });
  const ids = [...first.items, ...last.items].map((item) => item.id);
  expect(ids).toEqual([...new Set(ids)].sort());
  expect(ids).toHaveLength(43);
  for (const invalid of [
    { limit: 0 },
    { limit: 41 },
    { limit: 1.1 },
    { depth: 0 },
    { depth: 5 },
    { offset: -1 },
    { offset: 44 },
    { offset: Number.NaN },
  ])
    expect(() => layerDeep(input, path, invalid)).toThrow(ContextRequestError);
});

it('bounds traversal separately in each direction and reports an incomplete last page', () => {
  const input = graph([
    ...Array.from({ length: 4097 }, (_, i) => edge('focus', 'dependency-' + i)),
    edge('reader', 'focus'),
  ]);
  const page = layerDeep(input, path, { offset: 4096 });
  expect(page).toMatchObject({
    total: 4097,
    traversalLimited: true,
    truncated: true,
    nextOffset: null,
    items: [{ id: 'reader', direction: 'downstream' }],
  });
});

it('stops at a complete row when multibyte IDs reach the page size cap', () => {
  const input = graph(Array.from({ length: 40 }, (_, i) => edge('focus', 'म'.repeat(800) + i)));
  const first = layerDeep(input, path, { limit: 40 });
  expect(first.nextOffset).toBeGreaterThan(0);
  expect(first.nextOffset).toBeLessThan(40);
  expect(Buffer.byteLength(JSON.stringify(first.items))).toBeLessThanOrEqual(64 * 1024);
  const last = layerDeep(input, path, { limit: 40, offset: first.nextOffset! });
  expect(last.nextOffset).toBeNull();
  expect(new Set([...first.items, ...last.items].map((row) => row.id)).size).toBe(40);
});
