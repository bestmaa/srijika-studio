import {
  mkdtemp,
  mkdir,
  realpath,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createServiceWorkspace } from '../src/backend/workspace.js';
import {
  contextText,
  focusImpact,
  focusView,
  loadProjectImpact,
  readContextPage,
} from '../src/backend/context.js';
import { decodeCompactContext, encodeCompactContext } from '../src/backend/context-compact.js';
import { digest, sourceAt, type BackendImpactGraph } from '../src/backend/impact.js';

const field = 'orders/field/note';
const relative = 'apps/api/src/features/orders';
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const estimate = (value: unknown) => Math.ceil(bytes(value) / 3);

async function fixture() {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'context-pages-')));
  vi.stubEnv('XDG_CACHE_HOME', parent);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(parent, { recursive: true, force: true });
  });
  const root = join(parent, 'shop');
  await createServiceWorkspace(root, 'sqlite', []);
  const path = (file: string) => join(root, relative, file);
  const write = (file: string, source: string) =>
    writeFile(path(file), "import './orders.resource.js';\r\n" + source);
  return { root, parent, path, write };
}

it.each(['memory', 'disk'] as const)(
  'uses the first property span on cold and warm %s reads',
  async (cache) => {
    const { root, write } = await fixture();
    const cases = [
      ['access.ts', '// row.note\r\nconst x = row.note.note;', 3, 15],
      ['literal.ts', "const x = row['note'];", 2, 16],
      ['binding.ts', 'const {\r  note: message\r} = row;', 3, 3],
      ['key.ts', "const x = {\n  'note': 1 };", 3, 4],
      ['short.ts', 'const x = {note};', 2, 12],
      ['emoji.ts', "const x = '😀' + row.note;", 2, 22],
    ] as const;
    for (const [file, source] of cases) await write(file, source);
    await write('miss.ts', "const text = 'row.note'; // row.note\nread(row.notes);");
    for (const warm of [false, true]) {
      let reused = 0;
      const { graph } = await loadProjectImpact(root, undefined, {
        cache,
        onStats: (stats) => {
          reused = stats.reused;
        },
      });
      if (warm) expect(reused).toBeGreaterThanOrEqual(cases.length);
      const page = focusImpact(graph, field, { limit: 100, bytes: 98304 });
      const compact = focusView(graph, field, { compact: true, limit: 100, bytes: 98304 });
      for (const [file, source, line, column] of cases) {
        const id = 'file/' + relative + '/' + file;
        const row = page.items.find((item) => item.node.id === id)!;
        expect(row.node.location, file).toMatchObject({ line, column });
        const { start, end } = row.node.location;
        expect(("import './orders.resource.js';\r\n" + source).slice(start, end)).toBe('note');
        expect(row.reason).toContain('(inferred)');
        expect(contextText(page)).toContain(file + ':' + line + ':' + column);
        expect(compact.items).toContainEqual(
          expect.objectContaining({ id, line, column, inferred: true }),
        );
        expect(graph.nodes.find((node) => node.id === id)?.location).toMatchObject({
          line: 1,
          column: 1,
        });
      }
      const miss = page.items.find((item) => item.node.location.file.endsWith('/miss.ts'))!;
      expect(miss.node.location.line).toBe(1);
      expect(miss.reason).not.toContain('inferred');
      expect(JSON.stringify(page)).not.toContain('row.note');
    }
  },
);

it('returns bounded excerpts only for reviewed, current field matches on request', async () => {
  const { root, path, write, parent } = await fixture();
  await write(
    'pricing.ts',
    [
      "const token = 'do-not-copy';",
      'const value = row.note;',
      'read(row.note);',
      "read(row['note']);",
      'read(row.note);',
      'x'.repeat(300),
    ].join('\r\n'),
  );
  await write('private.ts', 'const confidential = row.note;');
  await write('nomatch.ts', '// only a comment: row.note');
  await write('wide.ts', ' '.repeat(200) + 'read(row.note);' + ' '.repeat(200));
  const { graph } = await loadProjectImpact(root, undefined, { cache: 'disk' });
  const options = { evidence: true, compact: true, bytes: 98304 };
  const page = await readContextPage(root, graph, field, options);
  if (!('compact' in page) || page.version !== 1) throw new Error('Expected compact page');
  expect(JSON.stringify(focusImpact(graph, field))).not.toContain('const value');
  expect(JSON.stringify(graph)).not.toContain('const value');
  const item = (path: string) => page.items.find((x) => x.file.endsWith(path));
  expect(item('/pricing.ts')?.evidence).toMatchObject({
    confidence: 'inferred',
    truncated: true,
    matches: [
      { line: 3, column: 19 },
      { line: 4, column: 10 },
      { line: 5, column: 11 },
    ],
  });
  expect(item('/pricing.ts')?.evidence?.matches[0]?.excerpt).toEqual([
    { line: 3, column: 1, text: 'const value = row.note;' },
    { line: 4, column: 1, text: 'read(row.note);' },
  ]);
  expect(item('/wide.ts')?.evidence?.matches[0]?.excerpt[1]?.text).toHaveLength(160);
  expect(item('/wide.ts')?.evidence?.matches[0]?.excerpt[1]?.text).toContain('row.note');
  expect(item('/private.ts')?.evidence).toBeUndefined();
  expect(item('/nomatch.ts')?.evidence).toBeUndefined();
  expect(JSON.stringify(page)).not.toMatch(/do-not-copy|confidential|only a comment/);
  const cache = join(parent, '.srijika-graph-cache');
  for (const name of await readdir(cache))
    expect(await readFile(join(cache, name), 'utf8')).not.toMatch(/row.note|pricing|do-not-copy/);
  await expect(readContextPage(root, graph, 'orders', options)).rejects.toThrow('field ID');
  await write('pricing.ts', 'const changed = row.note;');
  await expect(readContextPage(root, graph, field, options)).rejects.toThrow('Stale');
  if (process.platform !== 'win32') {
    const outside = join(parent, 'outside.ts');
    await writeFile(outside, 'const outside = row.note;');
    await rm(path('pricing.ts'));
    await symlink(outside, path('pricing.ts'));
    await expect(readContextPage(root, graph, field, options)).rejects.toThrow(/symbolic link/);
  }
});

it('round trips compact pages with inference, evidence, target IDs, test IDs and continuation', async () => {
  const { root, write } = await fixture();
  await write('one.ts', 'const value = row.note;');
  await write('one.test.ts', 'read(row.note);');
  const { graph } = await loadProjectImpact(root);
  let offset = 0;
  let pages = 0;
  let legacy = 0,
    packed = 0;
  do {
    const options = { compact: true, limit: 4, offset, revision: graph.revision, evidence: true };
    const original = await readContextPage(root, graph, field, options);
    if (!('compact' in original) || original.version !== 1)
      throw new Error('Expected compact page');
    const encoded = await readContextPage(root, graph, field, { ...options, compactV2: true });
    if (encoded.version !== 2) throw new Error('Expected version 2');
    expect(encoded).toEqual(encodeCompactContext(original));
    expect(decodeCompactContext(encoded)).toEqual(original);
    expect(estimate(encoded)).toBeLessThan(estimate(original));
    legacy += estimate(original);
    packed += estimate(encoded);
    offset = encoded.nextOffset ?? 0;
    pages++;
  } while (offset);
  expect(pages).toBeGreaterThan(1);
  expect(packed).toBeLessThan(legacy);
  const ref = await readContextPage(root, graph, 'file:one.test.ts', {
    compactV2: true,
    tokens: 500,
  });
  if (ref.version !== 2) throw new Error('Expected version 2');
  expect(ref.target[0]).toBeNull();
  expect(decodeCompactContext(ref).target.id).toBe('file/' + relative + '/one.test.ts');
  expect(ref.budget?.estimatedTokens).toBe(estimate(ref));
});

function graphWith(count: number): BackendImpactGraph {
  const node = (name: string) => ({
    id: 'file/' + name,
    kind: 'logic' as const,
    label: name,
    location: sourceAt(name),
  });
  const target = node('src/menu.ts');
  const items = Array.from({ length: count }, (_, i) => node('src/मेन्यू' + i + '.ts'));
  return {
    revision: digest('menu'),
    nodes: [target, ...items],
    edges: items.map((item) => ({
      from: item.id,
      to: target.id,
      reason: 'Imports module',
      location: item.location,
    })),
  };
}

it.each([
  [5, 'small', 500],
  [6, 'medium', 1500],
  [20, 'medium', 1500],
  [21, 'large', 4000],
] as const)(
  'chooses a stable budget for %i matches and respects both explicit caps',
  async (count, size, tokens) => {
    const graph = graphWith(count);
    const selector = 'file:menu.ts';
    const page = focusImpact(graph, selector, { budget: 'auto' });
    expect(page.budget).toEqual({
      size,
      tokens,
      estimatedTokens: estimate(page),
      bytesPerToken: 3,
    });
    expect(estimate(page)).toBeLessThanOrEqual(tokens);
    const options = { compactV2: true, budget: 'auto' as const, tokens: 340, bytes: 1024 };
    const compact = await readContextPage('.', graph, selector, options);
    expect(compact.budget).toMatchObject({ size, tokens: 340, estimatedTokens: estimate(compact) });
    expect(bytes(compact)).toBeLessThanOrEqual(1020);
    if (compact.nextOffset !== null) {
      const next = await readContextPage('.', graph, selector, {
        ...options,
        offset: compact.nextOffset,
        revision: compact.revision,
      });
      expect(next.budget?.size).toBe(size);
      expect(next.offset).toBe(compact.items.length);
    }
    expect(() => focusView(graph, selector, { budget: 'large', tokens: 1 })).toThrow('Increase');
  },
);

it('binds receipts to the project, selection, options and full page, including uncertain rows', async () => {
  const { root, parent, write, path } = await fixture();
  await write('a.ts', 'const a = row.note + 1;');
  await write('b.ts', 'const b = row.note + 1;');
  await write('c.ts', 'const c = row.note + 1;');
  const { graph } = await loadProjectImpact(root);
  const options = { compactV2: true, budget: 'medium' as const, limit: 3, delta: 'new' };
  const first = await readContextPage(root, graph, field, options);
  const receipt = first.delta?.receipt;
  if (!receipt || first.version !== 2) throw new Error('Expected receipt and rows');
  expect(first).toMatchObject({ delta: { status: 'fresh' }, nextOffset: 3 });
  const query = { ...options, delta: receipt };
  const again = await readContextPage(root, graph, field, query);
  expect(again).toMatchObject({
    items: [],
    delta: { status: 'unchanged', receipt },
    nextOffset: 3,
    revision: first.revision,
  });
  expect(again.budget?.estimatedTokens).toBe(estimate(again));
  expect(bytes(again)).toBeLessThan(bytes(first));
  for (const update of [
    { offset: 3 },
    { rank: 'distance' as const },
    { depth: 7 },
    { limit: 2 },
    { compactV2: false },
    { evidence: true },
    { budget: 'large' as const },
    { delta: '0'.repeat(64) },
  ])
    expect((await readContextPage(root, graph, field, { ...query, ...update })).delta?.status).toBe(
      'fresh',
    );
  const other = join(parent, 'other');
  await mkdir(other);
  expect((await readContextPage(other, graph, field, query)).delta?.status).toBe('fresh');
  expect((await readContextPage(root, graph, 'orders', query)).delta?.status).toBe('fresh');
  await expect(
    readContextPage(root, graph, field, { ...query, delta: '../anything' }),
  ).rejects.toThrow('receipt');
  await write('a.ts', 'const a = row.note + 2;');
  await rm(path('b.ts'));
  await write('d.ts', 'const d = row.note + 1;');
  const edited = (await loadProjectImpact(root)).graph;
  await expect(
    readContextPage(root, edited, field, { ...query, revision: first.revision }),
  ).rejects.toThrow('Stale');
  const changes = await readContextPage(root, edited, field, query);
  expect(changes).toMatchObject({
    delta: { status: 'changed', added: [2], edited: [0], removed: [1], order: [null, 2, null] },
    nextOffset: 3,
  });
  expect(changes.items).toHaveLength(2);
  expect(changes.budget?.estimatedTokens).toBe(estimate(changes));
  const full = await readContextPage(root, edited, field, options);
  let row = 0;
  const reconstructed = changes.delta?.order?.map((previous) =>
    previous === null ? changes.items[row++] : first.items[previous],
  );
  expect(reconstructed).toEqual(full.items);
  expect(changes.delta?.receipt).toBe(full.delta?.receipt);
  const uncertain = await readContextPage(root, edited, 'file:a.ts', {
    delta: 'new',
    compact: true,
  });
  await write('a.ts', 'const a = row.note + 2; import(name);');
  const next = (await loadProjectImpact(root)).graph;
  const added = await readContextPage(root, next, 'file:a.ts', {
    compact: true,
    delta: uncertain.delta!.receipt!,
  });
  expect(added.items).toContainEqual(expect.objectContaining({ kind: 'uncertain' }));
  const cache = join(parent, '.srijika-graph-cache');
  for (const file of await readdir(cache))
    expect(await readFile(join(cache, file), 'utf8')).not.toMatch(/note|orders|\.ts|apps|row\./);
  await loadProjectImpact(root, undefined, { cache: 'clear' });
  expect((await readContextPage(root, next, field, query)).delta?.status).toBe('fresh');
});

it('keeps source out of snapshots and treats missing, damaged or unsafe caches as fresh reads', async () => {
  const { parent, root, write } = await fixture();
  await write('a.ts', 'const payload = row.note;');
  const { graph } = await loadProjectImpact(root);
  const first = await readContextPage(root, graph, field, { delta: 'new', evidence: true });
  const request = { delta: first.delta!.receipt!, evidence: true };
  expect(JSON.stringify(first)).toContain('payload');
  const cache = join(parent, '.srijika-graph-cache');
  const file = join(cache, (await readdir(cache))[0]!);
  expect(await readFile(file, 'utf8')).not.toMatch(/payload|row.note/);
  await writeFile(file, '[null,{}]');
  expect((await readContextPage(root, graph, field, request)).delta?.status).toBe('fresh');
  vi.stubEnv('XDG_CACHE_HOME', '../not-absolute');
  const unavailable = await readContextPage(root, graph, field, request);
  expect(unavailable.delta).toEqual({ status: 'fresh', receipt: null });
  expect(unavailable.items).toEqual(first.items);
});

it('includes reviewed standalone server source and excludes credential files', async () => {
  const { root } = await fixture();
  const api = join(root, 'apps/api');
  await rm(join(root, 'srijika.workspace.json'));
  await mkdir(join(api, 'server'));
  for (const file of ['order.ts', 'credentials.ts']) {
    await writeFile(
      join(api, 'server', file),
      "import '../src/features/orders/orders.resource.js';\nread(row.note);\n",
    );
  }
  const { graph } = await loadProjectImpact(api);
  const page = await readContextPage(api, graph, field, { compact: true, evidence: true });
  if (!('compact' in page) || page.version !== 1) throw new Error('Expected compact page');
  expect(
    page.items.find((item) => item.file === 'server/order.ts')?.evidence?.matches[0],
  ).toMatchObject({ line: 2, column: 10 });
  expect(
    page.items.find((item) => item.file === 'server/credentials.ts')?.evidence,
  ).toBeUndefined();
});
