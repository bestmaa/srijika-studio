import {
  link,
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  selectInspection,
  presentInspection,
  type InspectionGraph,
  type InspectionSelection,
} from '../../packages/developer-engine/src/extension-view';
import {
  loadInspectionGraph,
  openInspectionSource,
} from '../../packages/developer-engine/src/extension-view-host';

let root: string, local: string;
const id = 'viewer::scene/gallery/entity/arch';
const owner = 'public/src/features/stone/view.js';
const asset = 'viewer::scene/gallery/mesh/tile';
const manifest = 'srijika.scene.json';
function configure(name: string) {
  return writeFile(
    join(local, manifest),
    JSON.stringify(
      {
        version: 1,
        id: 'gallery',
        entities: [{ id: 'arch', owner: name, refs: [{ kind: 'mesh', id: 'tile' }] }],
        assets: [{ id: 'tile', kind: 'mesh', runtime: true }],
      },
      null,
      2,
    ),
  );
}
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'inspection-view-')));
  local = join(root, 'app');
  await mkdir(join(local, 'public/src/features/stone'), { recursive: true });
  await writeFile(
    join(root, 'srijika.workspace.json'),
    JSON.stringify({ version: 3, apps: [{ id: 'viewer', kind: 'browser', root: 'app' }] }),
  );
  await writeFile(join(local, 'srijika.browser.json'), '{"version":1}');
  await writeFile(
    join(local, 'public/index.html'),
    '<script type="module" src="./src/main.js"></script>',
  );
  await writeFile(join(local, 'public/src/main.js'), "import './features/stone/view.js';");
  await writeFile(join(local, owner), 'export const size = 42;');
  await configure(owner);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it('isolates owner, source, issue and asset references for a custom inspector', async () => {
  const before = await readdir(root, { recursive: true });
  const graph = await loadInspectionGraph(root);
  const notice = {
    severity: 'warning' as const,
    code: 'check',
    message: 'Review',
    location: { file: 'app/' + manifest, line: 6, column: 1 },
  };
  const selected = selectInspection(graph, { id }, [
    notice,
    { ...notice, location: { file: 'elsewhere.ts', line: 1, column: 1 } },
  ]);
  expect(selected).toMatchObject({
    status: 'ready',
    incomplete: true,
    assets: [asset],
    selected: { id, owner: 'app/' + owner },
    diagnostics: [notice],
  });
  const { start, end } = selected.selected!.location;
  expect((await readFile(join(local, manifest), 'utf8')).slice(start, end)).toBe('"arch"');
  let custom = '';
  expect(
    await presentInspection(selected, {
      show(view) {
        custom = view.selected!.owner;
        expect(Object.isFrozen(view.edges)).toBe(true);
        expect(Reflect.set(view.selected!.location, 'file', 'outside')).toBe(false);
        expect(Reflect.set(view.related[0]!, 'id', 'other')).toBe(false);
      },
    }),
  ).toBe('shown');
  expect(custom).toBe('app/' + owner);
  expect(await presentInspection(selected)).toBe('unavailable');
  expect(
    await presentInspection(selected, {
      show() {
        throw new Error('No display');
      },
    }),
  ).toBe('unavailable');
  expect(selectInspection(graph, { id }, [notice])).toEqual(selected);
  expect(JSON.stringify(selected)).not.toContain(root);
  expect(JSON.stringify(selected)).not.toContain('export const size');
  expect(await readdir(root, { recursive: true })).toEqual(before);
});

it('accepts only approved graph IDs at current revision, denies injected paths and keeps services optional', async () => {
  const graph = await loadInspectionGraph(root, { cache: 'memory' });
  const query = { id, revision: graph.revision };
  const approve = vi.fn(() => false),
    open = vi.fn();
  expect(await openInspectionSource(root, query)).toBe('unavailable');
  const malicious = { ...query, path: '../../outside' };
  expect(await openInspectionSource(root, malicious, { approve, open })).toBe('denied');
  expect(await openInspectionSource(root, { ...query, id: '../outside' }, { approve, open })).toBe(
    'denied',
  );
  expect(approve).not.toHaveBeenCalled();
  expect(await openInspectionSource(root, query, { approve, open })).toBe('denied');
  expect(open).not.toHaveBeenCalled();
  expect(
    await openInspectionSource(root, query, {
      approve: (node) => Object.isFrozen(node.location),
      open,
    }),
  ).toBe('opened');
  expect(open).toHaveBeenCalledExactlyOnceWith(selectInspection(graph, query).selected!.location);
  expect(
    await openInspectionSource(root, query, {
      approve: () => true,
      open() {
        throw Error('Closed');
      },
    }),
  ).toBe('unavailable');
  expect(await readFile(join(local, owner), 'utf8')).toEqual('export const size = 42;');
});

it('revalidates after review and resolves a moved owner from the refreshed graph only', async () => {
  const graph = await loadInspectionGraph(root);
  const query = { id: 'viewer::file/' + owner, revision: graph.revision };
  const open = vi.fn();
  const moved = 'public/src/features/stone/gate.js';
  const approve = async () => {
    await rename(join(local, owner), join(local, moved));
    await writeFile(join(local, 'public/src/main.js'), "import './features/stone/gate.js';");
    await configure(moved);
    return true;
  };
  expect(await openInspectionSource(root, query, { approve, open })).toBe('stale');
  expect(open).not.toHaveBeenCalled();
  const current = await loadInspectionGraph(root);
  expect(selectInspection(current, query).status).toBe('stale');
  expect(selectInspection(current, { id: query.id }).status).toBe('unavailable');
  expect(selectInspection(current, { id }).selected!.owner).toBe('app/' + moved);
  const target = { id: 'viewer::file/' + moved, revision: current.revision };
  expect(await openInspectionSource(root, target, { approve: () => true, open })).toBe('opened');
  expect(open.mock.calls[0]?.[0]).toMatchObject({ file: 'app/' + moved, line: 1 });
});

it('fails closed when a source is replaced by a link or hidden during review', async () => {
  const graph = await loadInspectionGraph(root);
  const query = { id: 'viewer::file/' + owner, revision: graph.revision };
  const open = vi.fn();
  for (const action of ['exclude', 'link']) {
    let changed = false;
    const approve = async () => {
      if (action === 'exclude')
        await writeFile(
          join(local, 'srijika.disclosure.json'),
          JSON.stringify({ version: 1, excludePaths: [owner] }),
        );
      else {
        await rm(join(local, owner));
        const replace = process.platform === 'win32' ? link : symlink;
        await replace(join(root, 'srijika.workspace.json'), join(local, owner));
      }
      changed = true;
      return true;
    };
    expect(await openInspectionSource(root, query, { approve, open })).not.toBe('opened');
    expect(changed).toBe(true);
    if (action === 'exclude') await rm(join(local, 'srijika.disclosure.json'));
  }
  expect(open).not.toHaveBeenCalled();
});

it('bounds encoded one-hop selections, excludes stale or malformed links and handles incomplete data', () => {
  const revision = 'a'.repeat(64),
    location = { file: 'app/main.js', line: 1, column: 1 };
  const nodes = Array.from({ length: 64 }, (_, index) => ({
    app: 'viewer',
    id: 'source' + index,
    kind: 'asset',
    label: 'é'.repeat(1500),
    location,
  }));
  const edges = nodes.slice(1).map((node) => ({
    from: 'source0',
    to: node.id,
    kind: 'local',
    certainty: 'observed' as const,
    reason: 'uses',
    location,
    revision,
  }));
  const graph: InspectionGraph = {
    version: 1,
    revision,
    requiresFullVerification: false,
    nodes,
    edges,
  };
  const query = { id: 'source0', limit: 32 };
  const selected: InspectionSelection = selectInspection(graph, query);
  expect(selected.truncated).toBe(true);
  expect(Buffer.byteLength(JSON.stringify(selected))).toBeLessThanOrEqual(32768);
  expect(selected.edges.length).toBeLessThan(32);
  expect(selectInspection(undefined, query).status).toEqual('unavailable');
  expect(
    selectInspection({ ...graph, edges: [{ ...edges[0]!, revision: 'old' }] }, query),
  ).toMatchObject({ incomplete: true, related: [] });
  expect(
    selectInspection(
      { ...graph, nodes: [{ ...nodes[0]!, location: { ...location, file: '../escape' } }] },
      query,
    ).status,
  ).toBe('unavailable');
});
