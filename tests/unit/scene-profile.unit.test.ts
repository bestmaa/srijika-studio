import {
  cp,
  link,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, beforeEach, afterEach, expect, vi } from 'vitest';
import {
  sceneSchema,
  loadScene,
  loadProjectImpact,
  loadWorkspaceGraph,
  traceWorkspaceGraph,
  inspectBrowserProject,
} from '../../packages/developer-engine/src';
import { runSrijikaCli } from '../../packages/cli/src/cli';

let home: string, root: string;
const file = 'srijika.scene.json';
const base = { version: 1, id: 'gallery', entities: [], assets: [] };
const json = (name: string, body: unknown) =>
  writeFile(join(root, name), JSON.stringify(body, null, 2));
beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'scenes-')));
  root = join(home, 'gallery');
  await mkdir(join(root, 'public/src'), { recursive: true });
  await json('srijika.browser.json', { version: 1 });
  await writeFile(
    join(root, 'public/index.html'),
    '<script type="module" src="./src/main.js"></script>',
  );
  await writeFile(join(root, 'public/src/main.js'), 'export const origin = 0;');
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(home, { recursive: true, force: true });
});

it('publishes the CLI schema and equivalent local and glTF examples', async () => {
  const schema: unknown = JSON.parse(await readFile('docs/scenes/scene-v1.schema.json', 'utf8'));
  expect(JSON.parse(JSON.stringify(sceneSchema))).toEqual(schema);
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  expect(await runSrijikaCli(['scene', 'schema', '--json'])).toBe(0);
  expect(JSON.parse(String(log.mock.lastCall?.[0]))).toEqual(schema);
  const examples = [];
  for (const format of ['local', 'gltf']) {
    await cp('docs/scenes/' + format, root, { recursive: true });
    expect(await runSrijikaCli(['scene', 'inspect', '--project', root, '--json'])).toBe(1);
    expect(JSON.parse(String(log.mock.lastCall?.[0]))).toMatchObject({
      issues: [{ id: 'texture/tint', code: 'missing-file' }],
    });
    await writeFile(join(root, 'tint.png'), 'local fixture');
    const scene = await loadScene(root);
    expect(scene.issues).toEqual([]);
    expect(scene.revision).toMatch(/^[a-f0-9]{64}$/);
    expect(await runSrijikaCli(['scene', 'inspect', '--project', root, '--json'])).toBe(0);
    expect(JSON.parse(String(log.mock.lastCall?.[0]))).toEqual(scene);
    examples.push({ entities: scene.entities, assets: scene.assets });
    await rm(join(root, 'tint.png'));
  }
  expect(examples[0]).toEqual(examples[1]);
});

it('traces a shared shader through nested levels to source owners in a mixed workspace', async () => {
  const original = await inspectBrowserProject(root);
  const without = await loadProjectImpact(root);
  expect(without.graph.nodes.some((n) => n.id.startsWith('scene/'))).toBe(false);
  await writeFile(join(root, 'surface.glsl'), 'void main() {}');
  await json(file, {
    ...base,
    entities: [{ id: 'hall', owner: 'public/src/main.js', refs: [{ kind: 'level', id: 'top' }] }],
    assets: [
      { kind: 'level', id: 'top', refs: [{ kind: 'level', id: 'room' }] },
      { kind: 'level', id: 'room', refs: [{ kind: 'component', id: 'tile' }] },
      {
        kind: 'component',
        id: 'tile',
        refs: [
          { kind: 'material', id: 'stone' },
          { kind: 'material', id: 'sand' },
        ],
      },
      { kind: 'material', id: 'stone', refs: [{ kind: 'shader', id: 'surface' }] },
      { kind: 'material', id: 'sand', refs: [{ kind: 'shader', id: 'surface' }] },
      { kind: 'shader', id: 'surface', file: 'surface.glsl' },
    ],
  });
  expect(await inspectBrowserProject(root)).toEqual(original);
  await writeFile(
    join(home, 'srijika.workspace.json'),
    JSON.stringify({ version: 3, apps: [{ kind: 'browser', root: 'gallery', id: 'art' }] }),
  );
  const graph = await loadWorkspaceGraph(home);
  const callers = traceWorkspaceGraph(graph, 'art::file/surface.glsl');
  expect(callers).toContain('art::file/public/src/main.js');
  for (const id of [
    'material/stone',
    'material/sand',
    'component/tile',
    'level/room',
    'level/top',
    'entity/hall',
  ])
    expect(callers).toContain('art::scene/gallery/' + id);
  const scene = await loadScene(root);
  await writeFile(join(root, 'surface.glsl'), 'void main() { }');
  expect((await loadScene(root)).revision).not.toBe(scene.revision);
  expect((await loadWorkspaceGraph(home)).revision).not.toBe(graph.revision);
});

it('keeps missing, cyclic and procedural links uncertain with source locations', async () => {
  await json(file, {
    ...base,
    entities: [
      { id: 'a', parent: 'b', runtime: true, refs: [{ kind: 'mesh', id: 'lost' }] },
      { id: 'b', parent: 'a' },
      { id: 'c', parent: 'missing' },
    ],
    assets: [
      { kind: 'level', id: 'room', refs: [{ kind: 'level', id: 'room' }] },
      { kind: 'texture', id: 'ink', file: 'lost.png' },
    ],
  });
  const { issues } = await loadScene(root);
  expect(issues.map((row) => row.code).sort()).toEqual([
    'cycle',
    'cycle',
    'missing-file',
    'missing-reference',
    'missing-reference',
    'runtime',
  ]);
  expect(issues.every((row) => row.line > 1 && row.file === file)).toBe(true);
  const { graph } = await loadProjectImpact(root);
  expect(
    graph.nodes.filter((n) => n.id.startsWith('uncertain/scene/') && n.kind === 'uncertain'),
  ).toHaveLength(6);
  expect(graph.edges.some((e) => e.to === 'scene/gallery/mesh/lost')).toBe(false);
});

it('rejects unbounded, linked, withheld, ambiguous or escaping declarations', async () => {
  await writeFile(join(home, 'outside'), 'outside');
  await mkdir(join(home, 'external'));
  await writeFile(join(home, 'external', 'outside'), 'outside');
  await symlink(join(home, 'external'), join(root, 'alias'), 'junction');
  if (process.platform !== 'win32') await symlink(join(home, 'outside'), join(root, 'linked'));
  await link(join(home, 'outside'), join(root, 'hard'));
  for (const path of [
    '../outside',
    'a/../outside',
    '/outside',
    'x\\y',
    'C:/outside',
    'https://example.org/demo',
    'alias/outside',
    ...(process.platform !== 'win32' ? ['linked'] : []),
    'hard',
    '.env',
    'private.key',
  ]) {
    await json(file, { ...base, assets: [{ id: 'art', kind: 'texture', file: path }] });
    await expect(loadScene(root)).rejects.toThrow();
  }
  for (const patch of [
    { entities: [{ id: 'a' }, { id: 'a' }] },
    { assets: [{ kind: 'script', id: 'bad' }] },
    { entities: Array.from({ length: 1025 }, (_, i) => ({ id: 'e' + i })) },
    { entities: [{ id: 'x', refs: Array(65).fill({ kind: 'mesh', id: 'm' }) }] },
  ]) {
    await json(file, { ...base, ...patch });
    await expect(loadScene(root)).rejects.toThrow();
  }
  await json(file, { ...base, entities: [{ id: 'art', owner: 'public/src/main.js' }] });
  await json('srijika.disclosure.json', { version: 1, excludePaths: ['public/src'] });
  await expect(loadScene(root)).rejects.toThrow(/withheld/);
});

it('bounds local glTF import and reports unsupported extension and index edges', async () => {
  const gltf = 'model.gltf';
  await json(file, { ...base, gltf });
  const doc = {
    asset: { version: '2.0' },
    nodes: [{ name: 'tree', mesh: 3 }],
    extensionsUsed: ['procedural'],
  };
  await json(gltf, doc);
  expect((await loadScene(root)).issues).toMatchObject([
    { code: 'unsupported-gltf', file: gltf },
    { code: 'missing-mesh', file: gltf },
  ]);
  for (const patch of [
    { nodes: [{ name: 'a', children: [1] }, { name: 'b' }, { name: 'c', children: [1] }] },
    { images: [{ uri: '../outside' }] },
    { buffers: [{ uri: 'https://example.org/data' }] },
    { nodes: [{}] },
    { asset: { version: '1.0' } },
  ]) {
    await json(gltf, { ...doc, ...patch });
    await expect(loadScene(root)).rejects.toThrow();
  }
});

function direct(n: number) {
  return {
    ...base,
    entities: Array.from({ length: n }, (_, i) => ({
      id: 'piece' + i,
      refs: [{ kind: 'mesh', id: 'm' + Math.floor(i / 2) }],
    })),
    assets: [
      { kind: 'texture', id: 'tint', file: 'tint.png' },
      { kind: 'material', id: 'clay', refs: [{ kind: 'texture', id: 'tint' }] },
      ...Array.from({ length: n / 2 }, (_, i) => ({
        kind: 'mesh',
        id: 'm' + i,
        refs: [{ kind: 'material', id: 'clay' }],
      })),
    ],
  };
}
function exchange(n: number) {
  return {
    asset: { version: '2.0' },
    nodes: Array.from({ length: n }, (_, i) => ({ name: 'piece' + i, mesh: i >> 1 })),
    meshes: Array.from({ length: n / 2 }, (_, i) => ({
      name: 'm' + i,
      primitives: [{ material: 0 }],
    })),
    materials: [{ name: 'clay', normalTexture: { index: 0 } }],
    textures: [{ name: 'tint', source: 0 }],
    images: [{ uri: 'tint.png' }],
  };
}

it('measures synthetic owner-independent dependency recall and scene loading', async () => {
  const benchmark = process.env['SRIJIKA_SCENE_BENCHMARK'] === '1';
  await writeFile(join(root, 'tint.png'), 'one shared texture');
  for (const entities of [8, 512]) {
    const expected = ['material/clay: texture/tint'];
    for (let i = 0; i < entities; i++) {
      expected.push('entity/piece' + i + ': mesh/m' + Math.floor(i / 2));
      if (i % 2 === 0) expected.push('mesh/m' + i / 2 + ': material/clay');
    }
    for (const format of ['local', 'gltf']) {
      if (format === 'local') await json(file, direct(entities));
      else {
        await json(file, { ...base, gltf: 'source.gltf' });
        await json('source.gltf', exchange(entities));
      }
      const { graph } = await loadProjectImpact(root);
      const edges = new Set(graph.edges.map((e) => e.from + ': ' + e.to));
      const found = expected.filter((key) =>
        edges.has('scene/gallery/' + key.replace(': ', ': scene/gallery/')),
      ).length;
      expect(found).toBe(expected.length);
      const times: number[] = [];
      let peak = 0;
      for (let i = 0; i < (benchmark ? 11 : 1); i++) {
        const start = performance.now();
        const scene = await loadScene(root);
        times.push(performance.now() - start);
        peak = Math.max(peak, process.memoryUsage().heapUsed);
        expect(scene.entities).toHaveLength(entities);
        expect(scene.assets).toHaveLength(entities / 2 + 2);
        expect(scene.issues).toEqual([]);
      }
      times.sort((a, b) => a - b);
      if (benchmark)
        console.info({
          entities,
          format,
          assets: entities / 2 + 2,
          found,
          expected: expected.length,
          medianMs: times[5],
          maxMs: times[10],
          peakHeapMiB: peak / 1048576,
        });
    }
  }
}, 30000);
