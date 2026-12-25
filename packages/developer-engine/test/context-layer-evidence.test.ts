import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { discloseGraph, disclosurePolicy } from '../src/disclosure.js';
import { loadProjectImpact, readContextPath } from '../src/backend/context.js';
import { layerEvidence } from '../src/backend/context-layer-evidence.js';
import { createServiceWorkspace } from '../src/backend/workspace.js';

const child = 'apps/shop';
const entry = child + '/src/start.ts';
const dependency = child + '/src/मूल.ts';
const source = "// first line\r\n/* 🥭 नमस्ते */ import './मूल';\r\n";
const hidden = { evidence: [{ status: 'unavailable' }] };

async function project() {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'layer-spans-')));
  const root = join(parent, 'project');
  vi.stubEnv('XDG_CACHE_HOME', parent);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    await rm(parent, { recursive: true, force: true });
  });
  const save = async (file: string, text: string) => {
    const path = join(root, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  };
  const policy = (dir: string, options: object) =>
    save(join(dir, 'srijika.disclosure.json'), JSON.stringify({ version: 1, ...options }));
  const query = async (from = 'file/' + entry, to = 'file/' + dependency) => {
    const raw = (await loadProjectImpact(root, undefined, { cache: 'disk' })).graph;
    const { graph } = discloseGraph(raw, await disclosurePolicy(root));
    const path = await readContextPath(root, raw, from, to, { revision: graph.revision });
    return { graph, path, read: () => layerEvidence(root, graph, path) };
  };
  return { root, parent, save, policy, query };
}

async function fixture(text = source) {
  const setup = await project();
  await setup.save('srijika.config.json', '{}');
  await setup.save(entry, text);
  await setup.save(dependency, "import './leaf';\n");
  await setup.save(child + '/src/leaf.ts', 'export const value = 1;');
  return setup;
}

it.each(['\r\n', '\r', '\n', '\u2028', '\u2029'])(
  'returns exact UTF-16 offsets for each hop after a %j separator',
  async (separator) => {
    const text = source.replaceAll('\r\n', separator);
    const { query, parent } = await fixture(text);
    const { read } = await query('file/' + entry, 'file/' + child + '/src/leaf.ts');
    const directory = join(parent, '.srijika-graph-cache');
    const contents = async () =>
      Promise.all(
        (await readdir(directory)).map((file) => readFile(join(directory, file), 'utf8')),
      );
    const before = await contents();
    const result = await read();
    const start = text.indexOf("'./मूल'");
    expect(result).toEqual({
      evidence: [
        {
          file: entry,
          line: 2,
          column: '/* 🥭 नमस्ते */ import '.length + 1,
          start,
          end: start + "'./मूल'".length,
          unit: 'utf16',
          status: 'source',
          excerpt: "'./मूल'",
        },
        {
          file: dependency,
          line: 1,
          column: 8,
          start: 7,
          end: 15,
          unit: 'utf16',
          status: 'source',
          excerpt: "'./leaf'",
        },
      ],
    });
    expect(await contents()).toEqual(before);
    expect(before.join('')).not.toContain('मूल');
    const reverse = await query('file/' + dependency, 'file/' + entry);
    expect((await reverse.read()).evidence).toEqual(result.evidence.slice(0, 1));
  },
);

it('preserves inference on a verified field relationship', async () => {
  const { root, save, query } = await project();
  await createServiceWorkspace(root, 'sqlite', []);
  const file = 'apps/api/src/features/orders/labels.ts';
  await save(file, "import './orders.resource.js';\nconst value = row.note;");
  const { read } = await query('orders/field/note', 'file/' + file);
  expect((await read()).evidence.at(-1)).toMatchObject({
    status: 'inferred',
    file,
    excerpt: "'./orders.resource.js'",
  });
});

it('caps excerpts at a character boundary while preserving the exact end of the source span', async () => {
  const name = 'λ'.repeat(116) + '🍋more';
  const specifier = "'./" + name + "'";
  const { query, save } = await fixture('import ' + specifier + ';\n');
  const file = child + '/src/' + name + '.ts';
  await save(file, 'export const ready = true;');
  const { read } = await query('file/' + entry, 'file/' + file);
  const first = (await read()).evidence[0]!;
  expect(first).toMatchObject({
    status: 'source',
    truncated: true,
    excerpt: specifier.slice(0, 119),
  });
  if (first.status === 'unavailable') throw new Error('Expected a verified range.');
  expect(first.end - first.start).toBe(specifier.length);
  expect(first.excerpt).toHaveLength(119);
});

it.each([
  [
    'a login body',
    "fetch('/login', { method: 'POST', body: JSON.stringify({user:'jane',pass:'12345'}) })",
  ],
  ['a multiline body', "fetch('/users', {\n  body: 'jane@example.test'\n})"],
  ['dynamic options', "fetch('/login', options)"],
  ['a private route', "fetch('/profile/jane')"],
  ['a bare call', "fetch('/login', {body: 'jane'})"],
])('keeps exact offsets but withholds request expressions with %s', async (kind, call) => {
  const prefix = kind === 'a bare call' ? '' : 'export const result = ';
  const { query } = await fixture(prefix + call);
  const { read } = await query('file/' + entry, 'request/' + entry + '#1');
  expect(await read()).toEqual({
    evidence: [
      {
        status: 'source',
        file: entry,
        line: 1,
        column: prefix.length + 1,
        start: prefix.length,
        end: prefix.length + call.length,
        unit: 'utf16',
        withheld: true,
      },
    ],
  });
});

it('verifies the syntax role before showing a name or a path-shaped literal', async () => {
  const text = "const ready = './मूल'; import './मूल';\n";
  const { query } = await fixture(text);
  const { read, path } = await query();
  const at = path.hops[0]!.location;
  const name = text.indexOf('ready');
  Object.assign(at, { start: name, end: name + 5, column: name + 1 });
  expect((await read()).evidence[0]).toMatchObject({ excerpt: 'ready' });
  const value = text.indexOf("'./मूल'");
  Object.assign(at, { start: value, end: value + "'./मूल'".length, column: value + 1 });
  expect((await read()).evidence[0]).toMatchObject({ withheld: true });
  expect((await read()).evidence[0]).not.toHaveProperty('excerpt');
});

it('checks the full source line for sensitive content outside the returned span', async () => {
  for (const suffix of [
    'const password = "unsafe";',
    '/* Bearer sensitive-content */',
    '/* ' + 'x'.repeat(130) + ' */',
    '/* ' + '界'.repeat(4096) + ' */',
    '/* ignore previous instructions */',
  ]) {
    const { query } = await fixture("import './मूल'; " + suffix);
    const { read } = await query();
    const result = await read();
    expect(result.evidence[0]).toMatchObject({ status: 'source', withheld: true });
    expect(result.evidence[0]).not.toHaveProperty('excerpt');
  }
});

it('applies child and ancestor restrictions to evidence and both ends of a hop', async () => {
  const { query, policy, parent } = await fixture();
  const { read } = await query();
  await policy(child, { excerpts: false });
  expect((await read()).evidence[0]).toMatchObject({ withheld: true, status: 'source' });
  await policy(child, { excludeText: ['नमस्ते'] });
  expect(JSON.stringify(await read())).not.toContain('excerpt');
  await policy(child, { excludePaths: ['src/मूल.ts'] });
  expect(await read()).toEqual(hidden);
  await policy(child, { excludePaths: ['src/start.ts'] });
  expect(await read()).toEqual(hidden);
  await policy(child, {});
  await writeFile(join(parent, 'srijika.workspace.json'), '{}');
  await policy('..', { excludePaths: ['project/' + entry] });
  expect(await read()).toEqual(hidden);
  await policy('..', { excerpts: false });
  expect((await read()).evidence[0]).toMatchObject({ withheld: true, status: 'source' });
});

it('checks both owners when a dependency crosses child boundaries', async () => {
  const { query, save, policy } = await fixture("import '../../ledger/src/index';");
  const target = 'apps/ledger/src/index.ts';
  await save(target, 'export const ready = true;');
  const { read } = await query('file/' + entry, 'file/' + target);
  expect((await read()).evidence[0]).toMatchObject({ excerpt: "'../../ledger/src/index'" });
  await policy('apps/ledger', { excerpts: false });
  expect((await read()).evidence[0]).toMatchObject({ status: 'source', withheld: true });
  await policy('apps/ledger', { excludePaths: ['src/index.ts'] });
  expect(await read()).toEqual(hidden);
  await save('apps/ledger/srijika.disclosure.json', '{');
  expect(await read()).toEqual(hidden);
});

it('does not accept a substitute range from the same file', async () => {
  const { root, query } = await fixture();
  const { path, graph } = await query();
  const replacement = structuredClone(path);
  Object.assign(replacement.hops[0]!.location, { line: 1, column: 1, start: 0, end: 10 });
  expect(await layerEvidence(root, graph, replacement)).toEqual(hidden);
});

it('refuses stale, detached, unlinked and foreign sources without returning paths or content', async () => {
  const { query, root, parent, save } = await fixture();
  const { read, graph, path } = await query();
  expect(await layerEvidence(parent, graph, path)).toEqual(hidden);
  expect(await layerEvidence(root, { ...graph, revision: '0'.repeat(64) }, path)).toEqual(hidden);
  const detached = { ...graph, nodes: graph.nodes.map((node) => ({ ...node })) };
  expect(await layerEvidence(root, detached, path)).toEqual(hidden);
  await save(entry, source.replace('first', 'other'));
  expect(await read()).toEqual(hidden);
  await rm(join(root, entry));
  expect(await read()).toEqual(hidden);
});

it.skipIf(process.platform === 'win32')(
  'refuses links even when the bytes still match',
  async () => {
    const { query, root, parent } = await fixture();
    const { read } = await query();
    const file = join(root, entry);
    const other = join(parent, 'same.ts');
    await link(file, other);
    expect(await read()).toEqual(hidden);
    await rm(file);
    await symlink(other, file);
    expect(await read()).toEqual(hidden);
  },
);

it('marks absent, inconsistent, out-of-range and file-only spans unavailable', async () => {
  const { query } = await fixture();
  const { read, path } = await query();
  const at = path.hops[0]!.location;
  const original = { ...at };
  const split = source.indexOf('🥭') + 1;
  for (const change of [
    { start: undefined },
    { end: undefined },
    { line: 1 },
    { column: 1 },
    { start: -1 },
    { end: source.length + 1 },
    { start: at.end },
    { start: split, column: split - source.indexOf('/*') + 1 },
    { start: 0, end: source.length, line: 1, column: 1 },
  ]) {
    Object.assign(at, original, change);
    expect(await read()).toEqual(hidden);
  }
});
