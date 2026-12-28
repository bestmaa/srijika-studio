import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { libraryGraph, libraryImpact } from '../src/library-graph.js';
import { libraryContext } from '../src/library-context.js';

const roots: string[] = [];
const entry = 'src/features/indoor/Indoor.ui.tsx';
const sdk = '@sample/map';
const react = sdk + '/react';
const source = [
  "import DefaultMap, { Floor as View, type Style } from '@sample/map/react';",
  "import { Widget } from '@sample/mapbox';",
  "import { Local } from '@sample/local';",
  "const token = 'private-source-value';",
  'export const IndoorUI = () => <View token={token} />;',
].join('\n');

async function add(root: string, path: string, text: string) {
  const file = join(root, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
}

async function project() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'library-graph-')));
  roots.push(root);
  await add(root, 'srijika.config.json', JSON.stringify({ sourceOfTruth: 'tsx', entry }));
  await add(root, 'package.json', '{}');
  await add(
    root,
    'tsconfig.json',
    JSON.stringify({
      compilerOptions: { paths: { '@sample/local': ['src/local.ts'], '@app/*': ['src/*'] } },
    }),
  );
  await add(root, entry, source);
  await add(root, 'src/local.ts', 'export const Local = 1;');
  await add(
    root,
    'src/features/indoor/Indoor.connector.tsx',
    "import {IndoorUI} from './Indoor.ui.js';",
  );
  await add(
    root,
    'src/features/dash/Dash.connector.tsx',
    "import '@app/features/indoor/Indoor.connector'; import './cycle';",
  );
  await add(root, 'src/features/dash/cycle.ts', "export * from './Dash.connector';");
  await add(root, 'tests/dash.test.ts', "import '../src/features/dash/Dash.connector';");
  await add(root, 'tests/other.test.ts', "import '@sample/mapbox';");
  await add(
    root,
    'src/shared/widgets/pin/pin.types.ts',
    "export type { Pin as Marker } from '@sample/map';",
  );
  await add(
    root,
    'src/features/dash/slots/chart/parts/tip/useTip.ts',
    "import * as Tips from '@sample/map/hints';",
  );
  await add(
    root,
    'node_modules/@sample/map/index.js',
    "import '@sample/map/vendor'; throw new Error();",
  );
  await add(root, 'nested/srijika.config.json', '{}');
  await add(root, 'nested/other.ts', "import '@sample/map/already-owned';");
  return root;
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

it('traces aliases and exact package boundaries with type-only, namespace and re-export locations', async () => {
  const root = await project();
  const graph = await libraryGraph(root, sdk);
  expect(graph).toEqual(await libraryGraph(root, sdk));
  expect(graph.references).toHaveLength(5);
  expect(graph.references.filter((item) => item.file === entry)).toMatchObject([
    {
      module: react,
      exportName: 'default',
      localName: 'DefaultMap',
      typeOnly: false,
      line: 1,
      column: 8,
      owner: 'src/features/indoor',
    },
    { module: react, exportName: 'Floor', localName: 'View', typeOnly: false, line: 1, column: 22 },
    { module: react, exportName: 'Style', localName: 'Style', typeOnly: true },
  ]);
  const view = graph.references.find((item) => item.localName === 'View')!;
  expect(source.slice(view.start, view.end)).toBe('Floor');
  expect(graph.references).toContainEqual(
    expect.objectContaining({
      exportName: '*',
      localName: 'Tips',
      owner: 'src/features/dash/slots/chart/parts/tip',
    }),
  );
  expect(graph.references).toContainEqual(
    expect.objectContaining({
      exportName: 'Pin',
      localName: 'Marker',
      typeOnly: true,
      owner: 'src/shared/widgets/pin',
    }),
  );
  expect(JSON.stringify(graph)).not.toMatch(/private-source-value|mapbox|vendor|already-owned/);
  expect((await libraryGraph(root)).references.map((item) => item.package)).not.toContain(
    '@sample/local',
  );
  expect((await libraryGraph(root, react)).references).toHaveLength(3);
  await expect(libraryGraph(root, '../private')).rejects.toThrow(/package name/);
});

it('reports potential upgrade impact through cycles and related tests without claiming type verification', async () => {
  const root = await project();
  const graph = await libraryGraph(root, react);
  expect(graph.edges).toHaveLength(5);
  const impact = libraryImpact(graph);
  expect(impact).toMatchObject({
    typeCheck: 'not-run',
    assessment: 'potential',
    direct: [entry],
    owners: ['src/features/dash', 'src/features/indoor'],
    tests: ['tests/dash.test.ts'],
  });
  expect(impact.downstream).toContainEqual(
    expect.objectContaining({
      file: 'tests/dash.test.ts',
      distance: 3,
      via: 'src/features/dash/Dash.connector.tsx',
    }),
  );
  expect(libraryImpact(await libraryGraph(root, 'missing'))).toMatchObject({
    direct: [],
    downstream: [],
    owners: [],
    tests: [],
  });
});

it('keeps literal module references and inline import types, reporting ambiguous and dynamic sites', async () => {
  const root = await project();
  await add(
    root,
    'src/other.ts',
    [
      "type Config = import('@sample/map').Config;",
      "const load = import('@sample/map');",
      "const runtime = require('@sample/map');",
      'import(userChoice);',
      "import './unknown';",
      "import './local';",
    ].join('\n'),
  );
  await add(root, 'src/local.js', 'export const Local=0;');
  const graph = await libraryGraph(root, sdk);
  expect(graph.gaps).toMatchObject({ dynamic: 1, unresolved: 1, ambiguous: 1 });
  expect(graph.references.filter((item) => item.file === 'src/other.ts')).toMatchObject([
    { exportName: 'Config', typeOnly: true },
    { exportName: '*', typeOnly: false },
    { exportName: '*', typeOnly: false },
  ]);
});

it('honors project disclosure for files, imported identifiers and selectors', async () => {
  const root = await project();
  await add(
    root,
    'srijika.disclosure.json',
    JSON.stringify({
      version: 1,
      excludePaths: ['src/features/dash'],
      excludeText: ['Marker', 'mapbox'],
    }),
  );
  await add(root, 'src/secrets.ts', "import {Hidden} from '@sample/map';");
  const graph = await libraryGraph(root, sdk);
  expect(graph.gaps.withheld).toBeGreaterThan(0);
  expect(JSON.stringify([graph, libraryContext(graph), libraryImpact(graph)])).not.toMatch(
    /dash|Hidden|Marker|secrets|mapbox|private-source-value/,
  );
  await expect(libraryGraph(root, '@sample/mapbox')).rejects.toThrow(/disclosure/);
});

it('fits complete UTF-8 output within a token budget, reports omissions and saves bytes without truncation', async () => {
  const root = await project();
  const graph = await libraryGraph(root, sdk);
  const estimate = (value: unknown) =>
    Math.ceil((Buffer.byteLength(JSON.stringify(value)) + 1) / 3);
  const full = libraryContext(graph);
  expect(full.omitted).toEqual({ imports: 0, dependents: 0 });
  expect(full.budget.estimatedTokens).toEqual(estimate(full));
  expect(estimate(full)).toBeLessThan(estimate(graph) / 2);
  const compact = libraryContext(graph, 160);
  expect(estimate(compact)).toBeLessThanOrEqual(160);
  expect(compact.imports.length).toBeGreaterThan(0);
  expect(compact.imports.length + compact.omitted.imports).toEqual(full.imports.length);
  expect(compact.omitted.imports).toBeGreaterThan(0);
  expect(compact.omitted.dependents).toEqual(full.dependents.length);
  expect(() => libraryContext(graph, 1)).toThrow(/Minimum .*Recommended --tokens/);
  expect(() => libraryContext(graph, 24001)).toThrow(/24000/);
});

it('preserves UTF-8 budget boundaries, filters quoted values and excludes built-ins', async () => {
  const root = await project();
  await add(
    root,
    'src/écran.ts',
    [
      "import {Carte as Étage} from 'venue-kit';",
      "import { 'arbitrary string' as Local } from 'venue-kit';",
      "import {readFile} from 'fs/promises';",
      "export * as Widgets from 'venue-kit';",
    ].join('\n'),
  );
  const graph = await libraryGraph(root, 'venue-kit');
  expect(graph.references.map((ref) => ref.localName)).toEqual(['Étage', 'Widgets']);
  expect(graph.gaps.withheld).toBeGreaterThan(0);
  expect(JSON.stringify(await libraryGraph(root))).not.toMatch(/arbitrary string|readFile/);
  let minimum = 0;
  try {
    libraryContext(graph, 1);
  } catch (error) {
    minimum = Number(/Minimum (\d+) estimated/.exec(String(error))?.[1]);
  }
  expect(minimum).toBeGreaterThan(1);
  const answer = libraryContext(graph, minimum);
  expect(answer.budget.estimatedTokens).toBe(minimum);
  expect(answer.budget.estimatedTokens).toEqual(
    Math.ceil((Buffer.byteLength(JSON.stringify(answer)) + 1) / 3),
  );
  expect(() => libraryContext(graph, minimum - 1)).toThrow(/Minimum/);
});

it('refuses oversized source files before parsing their contents', async () => {
  const root = await project();
  await add(root, 'src/too-large.ts', ' '.repeat(4 * 1024 * 1024 + 1));
  await expect(libraryGraph(root, sdk)).rejects.toThrow(/4 MiB/);
});

it('never reclassifies withheld local baseUrl targets as package imports', async () => {
  const root = await project();
  await add(root, 'tsconfig.json', JSON.stringify({ compilerOptions: { baseUrl: 'src' } }));
  await add(root, 'src/internal/clinic.ts', 'export class Schedule {}');
  await add(
    root,
    entry,
    "import {Schedule} from 'internal/clinic'; import {Floor} from '@sample/map';",
  );
  await add(
    root,
    'srijika.disclosure.json',
    JSON.stringify({ version: 1, excludePaths: ['src/internal'] }),
  );
  const graph = await libraryGraph(root);
  expect(graph.gaps.withheld).toBeGreaterThan(0);
  expect(JSON.stringify(graph)).not.toMatch(/Schedule|internal\/clinic/);
  expect((await libraryGraph(root, 'internal')).references).toHaveLength(0);
});
