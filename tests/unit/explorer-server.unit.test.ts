import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as engine from '../../packages/developer-engine/src/index';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  startExplorer,
  type ExplorerServer,
  type ExplorerGraph,
} from '../../packages/cli/src/explorer/server';

let root: string, server: ExplorerServer | undefined;
const headers = { 'X-Srijika-View': '1' };
const file = 'public/src/features/lights/view.js';
const first = 'viewer::screen/first';
const second = 'viewer::screen/second';
const address = (path: string) => new URL(path, server!.url);
const api = (path: string) => fetch(address(path), { headers });

async function graph(base = ''): Promise<ExplorerGraph> {
  const response = await api('graph?base=' + base);
  expect(response.status).toBe(200);
  return response.json() as Promise<ExplorerGraph>;
}
function open(body: unknown) {
  return fetch(address('open'), {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'explorer-')));
});
afterEach(async () => {
  await server?.close();
  server = undefined;
  await rm(root, { recursive: true, force: true });
});

async function configure(label = 'Panel', extra = true) {
  const app = join(root, 'app');
  await mkdir(join(app, 'public/src/features/lights'), { recursive: true });
  await writeFile(
    join(root, 'srijika.workspace.json'),
    JSON.stringify({
      version: 3,
      apps: [{ id: 'viewer', kind: 'browser', root: 'app' }],
    }),
  );
  await writeFile(join(app, 'srijika.browser.json'), '{"version":1}');
  await writeFile(
    join(app, 'public/index.html'),
    '<script type="module" src="./src/main.js"></script>',
  );
  await writeFile(join(app, 'public/src/main.js'), "import './features/lights/view.js';");
  await writeFile(join(app, file), 'export const intensity = 5;');
  const node = (name: string, label: string) => ({
    id: 'screen/' + name,
    kind: 'screen',
    label,
    file,
    line: 1,
  });
  const nodes = [node('first', label), node('second', 'Panel')];
  if (extra) nodes.push(node('third', 'Menu'));
  const edge = (from: string, to: string) => ({
    from: 'screen/' + from,
    to: 'screen/' + to,
    file,
    line: 1,
    reason: 'opens',
  });
  await writeFile(
    join(app, 'srijika.connections.json'),
    JSON.stringify({
      version: 1,
      nodes,
      edges: [edge('first', 'second'), edge('second', 'first')],
    }),
  );
}

it('scopes assets and API calls to one random loopback address', async () => {
  await expect(startExplorer(root, { port: -1 })).rejects.toThrow();
  server = await startExplorer(root);
  expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{48}\/$/);
  const page = await fetch(server.url);
  expect(page.status).toBe(200);
  expect((await fetch(address('?node=' + encodeURIComponent(first)))).status).toBe(200);
  expect((await fetch(address('?tab=activity'))).status).toBe(200);
  expect(page.headers.get('referrer-policy')).toBe('no-referrer');
  expect(page.headers.get('cache-control')).toBe('no-store');
  const policy = page.headers.get('content-security-policy');
  expect(policy).toContain("default-src 'none'");
  expect(policy).toContain('script-src ' + server.url + 'app.js');
  expect(policy).toContain('style-src ' + server.url + 'app.css');
  expect(policy).not.toContain('unsafe-');
  expect((await fetch(address('app.js'))).headers.get('content-type')).toContain('javascript');
  expect((await fetch(address('app.css'))).headers.get('content-type')).toContain('text/css');
  const denied = await api('/');
  expect(denied.status).toBe(403);
  expect(JSON.stringify(Array.from(denied.headers)) + (await denied.text())).not.toContain(
    address('').pathname,
  );
  expect((await fetch(address('graph'))).status).toBe(403);
  expect(
    (
      await fetch(address('graph'), {
        headers: { ...headers, Origin: 'https://elsewhere.invalid' },
      })
    ).status,
  ).toBe(403);
  const spoofed = await new Promise<number | undefined>((accept, reject) => {
    get(address('graph'), { headers: { ...headers, Host: 'elsewhere.invalid' } }, (response) => {
      accept(response.statusCode);
      response.resume();
    }).on('error', reject);
  });
  expect(spoofed).toBe(403);
  for (const path of [
    'graph?base=oops',
    'graph?base=&base=',
    'dashboard?offset=-1',
    'app/other.ts',
    'open',
  ])
    expect((await api(path)).status).toBe(400);
  expect((await api('dashboard')).status).toBe(503);
  expect(await (await fetch(address('?tab=activity'))).text()).toContain('id="tasks" hidden');
  expect(await (await open({ id: first, revision: '0'.repeat(64) })).json()).toEqual({
    status: 'unavailable',
  });
  await Promise.all([server.close(), server.close()]);
});

it('preserves cycles and duplicate labels, refreshes changes and forgets older revisions', async () => {
  await configure();
  const before = await readdir(root, { recursive: true });
  server = await startExplorer(root);
  const initial = await graph();
  expect(initial).toMatchObject({ base: null, removed: [], editor: false, dashboard: false });
  expect(JSON.stringify(initial)).not.toContain(root);
  expect(JSON.stringify(initial)).not.toContain('export const intensity');
  expect(initial.rows.filter((row) => row.label === 'Panel')).toHaveLength(2);
  for (const [id, to] of [
    [first, second],
    [second, first],
  ]) {
    const selected = initial.rows.find((row) => row.id === id);
    expect(selected).toMatchObject({
      owner: 'app/public/src/features/lights',
      location: { file: 'app/' + file, line: 1 },
    });
    expect(selected?.links.find((link) => link.to === to)).toMatchObject({ reason: 'opens' });
  }
  expect(await graph(initial.revision)).toMatchObject({
    base: initial.revision,
    rows: [],
    removed: [],
  });
  await configure('Changed');
  const delta = await graph(initial.revision);
  expect(delta.base).toBe(initial.revision);
  expect(delta.rows.map((row) => row.id)).toEqual([first]);
  expect(delta.removed).toEqual([]);
  await configure('Again', false);
  const full = await graph(initial.revision);
  expect(full.base).toBeNull();
  expect(full.rows.length).toBeGreaterThan(1);
  expect(await readdir(root, { recursive: true })).toEqual(before);
});

it('does not echo an ID deleted at the same time as a policy change', async () => {
  await configure();
  server = await startExplorer(root);
  const initial = await graph();
  await configure('Panel', false);
  await writeFile(
    join(root, 'app/srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludeText: ['screen/third'] }),
  );
  const delta = await graph(initial.revision);
  expect(delta.base).toBeNull();
  expect(JSON.stringify(delta)).not.toContain('screen/third');
});

it('never includes newly withheld IDs in updates or incident links', async () => {
  await configure();
  server = await startExplorer(root);
  const initial = await graph();
  await writeFile(
    join(root, 'app/srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludeText: ['screen/second'] }),
  );
  const safe = await graph(initial.revision);
  expect(safe.withheld).toBeGreaterThan(0);
  expect(safe.requiresFullVerification).toBe(true);
  expect(safe.base).toBeNull();
  expect(JSON.stringify(safe)).not.toContain('screen/second');
});

it('only opens reviewed IDs from a current revision, including after review', async () => {
  await configure();
  const approve = vi.fn<() => Promise<boolean>>().mockResolvedValue(false);
  const editor = { approve, open: vi.fn() };
  server = await startExplorer(root, { editor });
  const { revision } = await graph();
  const request = { id: first, revision };
  expect((await open({ ...request, file: '../other' })).status).toBe(400);
  expect((await open({ ...request, id: 'x'.repeat(8193) })).status).toBe(400);
  expect(approve).not.toHaveBeenCalled();
  expect(await (await open(request)).json()).toEqual({ status: 'denied' });
  approve.mockResolvedValue(true);
  expect(await (await open(request)).json()).toEqual({ status: 'opened' });
  expect(editor.open).toHaveBeenCalledWith(
    expect.objectContaining({ file: 'app/' + file, line: 1 }),
  );
  approve.mockImplementationOnce(async () => {
    await configure('Changed');
    return true;
  });
  expect(await (await open(request)).json()).toEqual({ status: 'stale' });
  expect(await (await open(request)).json()).toEqual({ status: 'stale' });
  expect(editor.open).toHaveBeenCalledTimes(1);
});

it('shares in-flight dashboard requests independently of workspace discovery and limits output', async () => {
  const dashboard = vi.fn(async (offset: number) => {
    if (offset === 1) throw new Error(root);
    if (offset === 2) return 'z'.repeat(256 * 1024);
    await new Promise((resolve) => setTimeout(resolve, 50));
    return { offset };
  });
  server = await startExplorer(root, { dashboard });
  const missing = await api('graph');
  expect(missing.status).toBe(503);
  expect(await missing.json()).toMatchObject({ dashboard: true });
  const pages = await Promise.all([api('dashboard?offset=0'), api('dashboard')]);
  for (const page of pages) expect(await page.json()).toEqual({ offset: 0 });
  expect(dashboard).toHaveBeenCalledTimes(1);
  const revision = 'c'.repeat(64);
  expect((await api('dashboard?offset=3&page=' + revision)).status).toBe(200);
  expect(dashboard).toHaveBeenLastCalledWith(3, revision);
  expect((await api('dashboard?offset=3&page=invalid')).status).toBe(400);
  expect(await (await fetch(address('?tab=activity'))).text()).not.toContain('id="tasks" hidden');
  for (const offset of [1, 2]) {
    const failed = await api('dashboard?offset=' + offset);
    expect(failed.status).toBe(503);
    expect(await failed.text()).not.toContain(root);
  }
  expect(await readdir(root)).toEqual([]);
});

it('rejects oversized graph projections before publishing a revision and recovers on retry', async () => {
  await configure();
  server = await startExplorer(root);
  const oversized: engine.WorkspaceGraph = {
    version: 1,
    revision: '9'.repeat(64),
    apps: [],
    requiresFullVerification: false,
    edges: [],
    nodes: Array.from({ length: 2048 }, (_, n) => ({
      id: 'viewer::screen/' + n,
      label: '界'.repeat(1536),
      kind: 'screen',
      app: 'viewer',
      location: { file: 'app/' + file, line: 1, column: 1 },
    })),
  };
  const loader = vi.spyOn(engine, 'loadWorkspaceGraph').mockResolvedValueOnce(oversized);
  try {
    expect((await api('graph')).status).toBe(503);
    expect((await graph(oversized.revision)).base).toBeNull();
  } finally {
    loader.mockRestore();
  }
});
