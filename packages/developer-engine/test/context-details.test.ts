import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import {
  ContextRequestError,
  focusImpact,
  loadProjectImpact,
  readContextPage,
  readContextPath,
} from '../src/backend/context.js';
import { decodeCompactContext } from '../src/backend/context-compact.js';
import { digest, sourceAt, type BackendImpactGraph } from '../src/backend/impact.js';
import { createServiceWorkspace } from '../src/backend/workspace.js';
import { focusedWorkspaceContext } from '../src/workspace-focus.js';
import type { WorkspaceGraph } from '../src/workspace-graph-model.js';

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const field = 'orders/field/note';
const base = 'apps/api/src/features/orders/';
const selector = 'file:entry.ts';

async function fixture() {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'context-details-')));
  vi.stubEnv('XDG_CACHE_HOME', parent);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(parent, { recursive: true, force: true });
  });
  const root = join(parent, 'shop');
  await createServiceWorkspace(root, 'sqlite', []);
  const save = (name: string, source: string) => writeFile(join(root, base, name), source);
  const scan = async () => (await loadProjectImpact(root)).graph;
  return { root, save, scan };
}

async function minimum(run: () => unknown) {
  try {
    await run();
  } catch (error) {
    if (!(error instanceof ContextRequestError)) throw error;
    const found = /Minimum (\d+) estimated tokens, (\d+) UTF-8 bytes/.exec(error.message);
    if (!found) throw error;
    return { tokens: Number(found[1]), bytes: Number(found[2]), message: error.message };
  }
  throw new Error('Expected a page budget diagnostic.');
}

it.each([{}, { compact: true }, { compactV2: true }])(
  'measures the first whole row at an offset, including evidence and metadata in %j',
  async (format) => {
    const { root, save, scan } = await fixture();
    const source =
      "import './orders.resource.js';\nconst label = row.note + '" + 'ह'.repeat(150) + "';\n";
    await save('a.ts', source);
    await save('b.ts', source.repeat(3));
    const graph = await scan();
    const options = {
      ...format,
      budget: 'small' as const,
      evidence: true,
      offset: 1,
      limit: 1,
      quality: true,
    };
    const page = (tokens: number, bytes: number) =>
      readContextPage(root, graph, field, { ...options, tokens, bytes });
    const min = await minimum(() => page(1, 1024));
    expect(min.message).toMatch(
      /Increase --tokens and --bytes.*Recommended --tokens \d+ --bytes \d+/,
    );
    const exact = await page(min.tokens, min.bytes);
    expect(exact.items).toHaveLength(1);
    expect(JSON.stringify(exact)).toContain('ह');
    expect(exact.budget?.estimatedTokens).toBe(min.tokens);
    expect(bytes(exact)).toBe(min.bytes);
    expect((await minimum(() => page(min.tokens - 1, min.bytes))).message).toMatch(
      /^Increase --tokens to/,
    );
    expect((await minimum(() => page(min.tokens, min.bytes - 1))).message).toMatch(
      /^Increase --bytes to/,
    );
    const recommended = /Recommended --tokens (\d+) --bytes (\d+)/.exec(min.message)!;
    expect((await page(+recommended[1]!, +recommended[2]!)).items).toEqual(exact.items);
  },
);

it('measures empty results, byte-only limits and unsupported rows without rounding up the request', async () => {
  const node = {
    id: 'root',
    kind: 'logic' as const,
    label: 'ह'.repeat(400),
    location: sourceAt('src/index.ts'),
  };
  const graph: BackendImpactGraph = { nodes: [node], edges: [], revision: digest('root') };
  const min = await minimum(() => focusImpact(graph, 'root', { bytes: 1024 }));
  expect(min.message).toMatch(/^Increase --bytes to.*Recommended --bytes/);
  const exact = focusImpact(graph, 'root', { bytes: min.bytes });
  expect(bytes(exact)).toBe(min.bytes);
  expect(exact.items).toEqual([]);
  expect(exact.budget).toBeUndefined();
  node.label = 'ह'.repeat(32768);
  expect(() => focusImpact(graph, 'root', { tokens: 1 })).toThrow(/No supported page.*98304 bytes/);
});

it('checks both caps when the digits of the smallest token limit widen the page', async () => {
  const node = {
    id: 'root',
    kind: 'logic' as const,
    label: '',
    location: sourceAt('src/index.ts'),
  };
  const graph: BackendImpactGraph = { nodes: [node], edges: [], revision: digest('root') };
  const read = () => focusImpact(graph, 'root', { tokens: 1, bytes: 1024 });
  const bare = await minimum(read);
  node.label = 'x'.repeat(1026 - bare.bytes);
  const min = await minimum(read);
  expect(min.message).toMatch(/^Increase --tokens and --bytes/);
  expect(min.bytes).toBe(1026);
  expect(bytes(focusImpact(graph, 'root', { tokens: min.tokens, bytes: min.bytes }))).toBe(
    min.bytes,
  );
});

it('includes the workspace newline in the next complete compact item at the page boundary', async () => {
  const node = 'app::file/index.ts';
  const caller = 'app::file/' + 'ह'.repeat(250) + '.ts';
  const graph: WorkspaceGraph = {
    version: 1,
    revision: digest('workspace'),
    apps: [],
    requiresFullVerification: false,
    nodes: [node, caller].map((id) => ({
      id,
      app: 'app',
      kind: 'logic',
      label: id,
      location: sourceAt(id.slice(10)),
    })),
    edges: [
      {
        from: caller,
        to: node,
        kind: 'local',
        reason: 'Imports module',
        certainty: 'observed',
        location: sourceAt('src/menu.ts'),
        revision: digest('workspace'),
      },
    ],
  };
  const page = (tokens: number) =>
    focusedWorkspaceContext(graph, { node, tokens, offset: 1, revision: graph.revision });
  const min = await minimum(() => page(256));
  expect(bytes(page(min.tokens)) + 1).toBe(min.bytes);
  expect(() => page(min.tokens - 1)).toThrow(/Increase --tokens.*Recommended --tokens/);
  graph.nodes[1]!.location.file = 'x'.repeat(73000);
  expect(() => page(24000)).toThrow(/No supported page.*24000 tokens/);
});

it('replays the winning branch of a later compact page and rejects stale or inaccessible paths', async () => {
  const { root, save, scan } = await fixture();
  await save('entry.ts', "import './right';\nimport './left';\n");
  await save('left.ts', "import './leaf';\n");
  await save('right.ts', "import './leaf';\n");
  await save('leaf.ts', 'export const id = 1;\n');
  const graph = await scan();
  const detailed = focusImpact(graph, selector);
  const compact = { compactV2: true, limit: 2 };
  const first = await readContextPage(root, graph, selector, compact);
  const { revision } = first;
  const second = await readContextPage(root, graph, selector, {
    ...compact,
    offset: first.nextOffset!,
    revision,
  });
  if (second.version !== 2) throw new Error('Expected compact rows');
  const target = decodeCompactContext(second).items[0]!.id;
  const path = await readContextPath(root, graph, selector, target, { revision });
  const row = detailed.items.find((m) => m.node.id === target)!;
  expect(path.hops.map((hop) => hop.id)).toEqual(row.path);
  expect(path.hops.map((hop) => hop.id)).toEqual(['file/' + base + 'left.ts', target]);
  expect(path.hops.map((hop) => hop.location.line)).toEqual([2, 1]);
  expect(path.hops.at(-1)).toMatchObject({
    reason: row.reason,
    relation: row.relation,
    status: 'observed',
  });
  expect(JSON.stringify(path)).not.toContain('right.ts');
  expect(path).toEqual(await readContextPath(root, graph, selector, target, { revision }));
  await expect(readContextPath(root, graph, selector, target, {})).rejects.toThrow('revision');
  await expect(
    readContextPath(root, graph, selector, target, { revision, depth: 1 }),
  ).rejects.toThrow('accessible');
  await save('leaf.ts', 'export const id = 2;\n');
  const edited = await scan();
  await expect(readContextPath(root, edited, selector, target, { revision })).rejects.toThrow(
    'Stale',
  );
  await writeFile(
    join(root, 'srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludePaths: [base + 'leaf.ts'] }),
  );
  const visible = await readContextPage(root, edited, selector, compact);
  await expect(
    readContextPath(root, edited, selector, target, { revision: visible.revision }),
  ).rejects.toThrow('accessible');
  await expect(
    readContextPath(root, edited, selector, target, { revision: edited.revision }),
  ).rejects.toThrow('accessible');
});

it('marks declared and inferred hops, limits excerpts to opt-in field matches and applies disclosure', async () => {
  const { root, save, scan } = await fixture();
  await save('entry.ts', 'const label = row.note;\n');
  const target = 'file/' + base + 'entry.ts';
  await writeFile(
    join(root, 'srijika.connections.json'),
    JSON.stringify({
      version: 1,
      nodes: [],
      edges: [
        { from: target, to: field, file: base + 'entry.ts', line: 1, reason: 'Reads order note' },
      ],
    }),
  );
  const graph = await scan();
  const { revision } = graph;
  const fromFile = await readContextPath(root, graph, selector, field, { revision });
  expect(fromFile.hops[0]).toMatchObject({ status: 'declared', reason: 'Reads order note' });
  const path = await readContextPath(root, graph, field, target, { revision });
  expect(path.hops[0]?.status).toBe('inferred');
  expect(path.hops[0]?.evidence).toBeUndefined();
  const evidence = await readContextPath(root, graph, field, target, { revision, evidence: true });
  expect(JSON.stringify(evidence)).toContain('const label');
  await writeFile(
    join(root, 'srijika.disclosure.json'),
    JSON.stringify({ version: 1, excerpts: false }),
  );
  const restricted = await readContextPage(root, graph, field, { evidence: true, quality: true });
  const filtered = await readContextPath(root, graph, field, target, {
    revision: restricted.revision,
    evidence: true,
  });
  expect(JSON.stringify(filtered)).not.toContain('const label');
  expect(filtered.hops[0]?.evidence?.withheld).toBe(true);
  expect(restricted.quality?.evidence).toBe('unverifiable');
});

it('reports scoped coverage, missing imports and prior receipt validity without disclosing hidden counts', async () => {
  const { root, save, scan } = await fixture();
  await save('entry.ts', "import './one';\n");
  await save('one.ts', 'export const value = 1;');
  await save('unused.ts', "import './absent';");
  await save('alone.ts', 'export {};');
  const original = await scan();
  const request = { quality: true, compactV2: true, delta: 'new' };
  const first = await readContextPage(root, original, selector, request);
  expect(first.quality).toEqual({
    analysis: 'complete',
    coverage: { included: 1, reachable: 1 },
    omitted: { before: 0, after: 0, budget: 0 },
    unresolvedImports: 0,
    missingDependencies: 0,
    next: [],
  });
  expect(
    (await readContextPage(root, original, 'file:alone.ts', { quality: true })).quality,
  ).toMatchObject({
    analysis: 'empty',
    coverage: { included: 0, reachable: 0 },
  });
  const repeat = { ...request, delta: first.delta!.receipt! };
  expect((await readContextPage(root, original, selector, repeat)).quality?.receipt).toBe(
    'current',
  );
  expect(
    (await readContextPage(root, original, selector, { ...repeat, delta: '0'.repeat(64) })).quality
      ?.receipt,
  ).toBe('unverifiable');
  await save('one.ts', "import './missing';\n");
  const edited = await scan();
  const next = await readContextPage(root, edited, selector, repeat);
  expect(next.quality).toMatchObject({
    analysis: 'incomplete',
    unresolvedImports: 1,
    missingDependencies: 1,
    receipt: 'stale',
    next: [base + 'one.ts'],
  });
  const limited = await readContextPage(root, edited, selector, { quality: true, depth: 1 });
  expect(limited.quality).toMatchObject({ analysis: 'incomplete', unresolvedImports: 1 });
  await writeFile(
    join(root, 'srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludePaths: [base + 'one.ts'] }),
  );
  const restricted = await readContextPage(root, edited, selector, repeat);
  expect(restricted.quality).toMatchObject({
    analysis: 'incomplete',
    restricted: true,
    coverage: { included: 0, reachable: 0 },
    unresolvedImports: 0,
    missingDependencies: 0,
    receipt: 'unverifiable',
    next: [],
  });
  expect(JSON.stringify(restricted)).not.toMatch(/withheld|one\.ts|missing\.ts|unused\.ts/);
});

it('distinguishes a byte or token cut from pagination and keeps defaults byte-for-byte stable', async () => {
  const { root, save, scan } = await fixture();
  await save('entry.ts', 'export const order = 1;');
  for (let index = 0; index < 12; index++) await save('leaf' + index + '.ts', "import './entry';");
  const graph = await scan();
  for (const format of [{}, { compact: true }, { compactV2: true }]) {
    const original = await readContextPage(root, graph, selector, format);
    const plain = await readContextPage(root, graph, selector, { ...format, quality: false });
    expect(JSON.stringify(plain)).toBe(JSON.stringify(original));
    expect(plain).not.toHaveProperty('quality');
    const opts = { ...format, offset: 1, quality: true, limit: 8 };
    const sample = await readContextPage(root, graph, selector, { ...opts, limit: 2 });
    const byteCap = Math.max(1024, bytes(sample));
    const tokenCap = Math.ceil((bytes(sample) + 96) / 3);
    for (const cap of [{ tokens: tokenCap }, { bytes: byteCap }]) {
      const page = await readContextPage(root, graph, selector, { ...opts, ...cap });
      const included = page.items.length;
      expect(included).toBeLessThan(8);
      expect(bytes(page)).toBeLessThanOrEqual(cap.bytes ?? tokenCap * 3);
      expect(page.quality).toMatchObject({
        analysis: 'complete',
        coverage: { included, reachable: 12 },
        omitted: { before: 1, after: 11 - included, budget: 8 - included },
      });
      expect(page.quality?.next).toHaveLength(1);
    }
    const limited = await readContextPage(root, graph, selector, opts);
    expect(limited.quality?.omitted).toEqual({ before: 1, after: 3, budget: 0 });
  }
});
