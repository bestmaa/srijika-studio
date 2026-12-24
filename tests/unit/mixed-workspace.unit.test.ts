import { createHash } from 'node:crypto';
import {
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
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it, onTestFinished, vi } from 'vitest';
import { runSrijikaCli } from '../../packages/cli/src/cli';
import { createSrijikaMcpServer } from '../../packages/mcp-server/src';
import {
  createServiceWorkspace,
  discoverWorkspaceApps,
  initializeBackend,
  mixedId,
  parseMixedWorkspace,
  resolveContextRoot,
  type MixedApp,
} from '../../packages/developer-engine/src';

const manifest = 'srijika.workspace.json';
const apps: MixedApp[] = [
  {
    id: 'shop',
    root: 'north/web',
    kind: 'react',
    mount: '/shop',
    editor: { label: 'Local layout', color: '#004466' },
  },
  { id: 'portal', root: 'south/web', kind: 'react' },
  { id: 'stock', root: 'north/api', kind: 'api', databaseRef: 'inventory' },
  { id: 'orders', root: 'south/api', kind: 'api', databaseRef: 'sales' },
  { id: 'types', root: 'packages/types', kind: 'package' },
  { id: 'shop-service', root: 'services/shop', kind: 'service', databaseRef: 'sales' },
];
const json = (entries: MixedApp[]) => JSON.stringify({ version: 3, apps: entries });

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mixed-registry-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  for (const app of apps) {
    const dir = join(root, app.root);
    if (app.kind === 'service') {
      await mkdir(join(root, 'services'));
      await createServiceWorkspace(dir, 'sqlite', ['admin']);
      continue;
    }
    await mkdir(dir, { recursive: true });
    if (app.kind === 'api') {
      await initializeBackend(dir, app.id === 'stock' ? 'sqlite' : 'postgres');
      await mkdir(join(dir, 'src/features', app.id), { recursive: true });
      await writeFile(
        join(dir, 'src/features', app.id, app.id + '.resource.ts'),
        `export default {id:'${app.id}',fields:{id:{type:'uuid',primary:true}, note:{type:'text'}},operations:{list:{policy:'reader'}}} as const;`,
      );
    } else {
      await writeFile(
        join(dir, app.kind === 'react' ? 'srijika.config.json' : 'package.json'),
        '{}',
      );
      await mkdir(join(dir, 'src'));
      await writeFile(join(dir, 'src', app.id + '.ts'), 'export const value = 1;');
    }
  }
  return root;
}

async function sourceHash(root: string) {
  const digest = createHash('sha256');
  for (const path of (await readdir(root, { recursive: true, withFileTypes: true }))
    .filter((p) => p.isFile())
    .map((p) => join(p.parentPath, p.name))
    .sort()) {
    if (path !== join(root, manifest))
      digest.update(path.slice(root.length)).update(await readFile(path));
  }
  return digest.digest('hex');
}

async function measure(root: string) {
  const times: number[] = [];
  for (let i = 0; i < 6; i++) {
    const start = performance.now();
    await discoverWorkspaceApps(root);
    times.push(performance.now() - start);
  }
  return { first: times[0], median: times.slice(1).sort((a, b) => a - b)[2] };
}

it('adopts six roots without moving sources and returns matching CLI and MCP context', async () => {
  const root = await fixture();
  const large = !!process.env['SRIJIKA_MIXED_BENCHMARK'];
  if (large)
    for (let i = 0; i < 250; i++)
      await mkdir(join(root, 'archive', String(i), 'one/two/three'), { recursive: true });
  const before = await sourceHash(root);
  const scan = await discoverWorkspaceApps(root);
  expect(scan.apps).toHaveLength(5);
  await expect(resolveContextRoot(root, 'api')).rejects.toThrow(/Ambiguous/);
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  onTestFinished(() => log.mockRestore());
  const query = async (project: string, selector: string, app?: string) => {
    expect(
      await runSrijikaCli([
        'context',
        selector,
        '--json',
        '--project',
        project,
        ...(app ? ['--app', app] : []),
      ]),
    ).toBe(0);
    return JSON.parse(String(log.mock.lastCall?.[0])) as unknown;
  };
  const old = await query(join(root, 'south/api'), 'orders/field/note');
  const unmarked = large && (await measure(root));
  await writeFile(join(root, manifest), json(apps));
  const result = await discoverWorkspaceApps(root);
  expect(result.source).toBe('mixed');
  expect(result.apps).toHaveLength(6);
  expect(result.apps.at(-1)).toMatchObject({ members: [{ id: 'api' }, { id: 'admin' }] });
  expect(JSON.stringify(result)).not.toMatch(/Local layout|004466|postgres|sqlite/);
  for (const app of apps) {
    const path = join(root, app.root);
    expect(await resolveContextRoot(root, app.id)).toBe(path);
    expect(await resolveContextRoot(root, './' + app.root)).toBe(path);
  }
  expect(await query(root, 'orders/field/note', 'orders')).toEqual(old);
  await expect(resolveContextRoot(join(root, 'services/shop/apps/api'))).rejects.toThrow(
    /service workspace root/,
  );
  await expect(resolveContextRoot(root, './services/shop/apps/api')).rejects.toThrow(/Invalid app/);

  const server = createSrijikaMcpServer({ projectRoot: root, profile: 'context' });
  const client = new Client({ name: 'mixed-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  onTestFinished(async () => {
    await client.close();
    await server.close();
  });
  const listing = await client.callTool({ name: 'srijika_workspace_discover', arguments: {} });
  expect(listing.structuredContent).toMatchObject(result);
  const request = (app: string, selector: string) =>
    client.callTool({ name: 'srijika_context', arguments: { app, selector } });
  for (const [app, selector] of [
    ['shop', 'file:src/shop.ts'],
    ['portal', 'file:src/portal.ts'],
    ['types', 'file:src/types.ts'],
    ['stock', 'stock/field/note'],
    ['orders', 'orders/field/note'],
    ['shop-service', 'recoverykeys/field/digest'],
  ] as const) {
    const data = await request(app, selector);
    expect(data.isError, JSON.stringify(data.content)).toBeFalsy();
    expect(data.structuredContent).toEqual({ result: await query(root, selector, app) });
  }
  expect((await request('../orders', 'orders/field/note')).isError).toBe(true);
  expect(await sourceHash(root)).toEqual(before);
  if (large) console.info({ unmarked, registered: await measure(root) });
  await rm(join(root, 'south/api/srijika.database.json'));
  expect((await request('orders', 'orders/field/note')).isError).toBe(true);
  await rm(join(root, manifest));
  expect((await discoverWorkspaceApps(root)).source).toBe('scan');
}, 60000);

it('rejects invalid entries without echoing secrets or allowing overlap', () => {
  const api = apps[2]!;
  const value = 'postgres://sample.invalid/unused';
  for (const field of [
    { id: '../api' },
    { databaseRef: value },
    { url: value },
    { mount: '//outside' },
    { root: '../outside' },
    { root: 'part/'.repeat(12) + 'child' },
    { root: 'private/.env.local' },
    { root: 'one\\two' },
    { root: 'one/.git/data' },
    { root: '/abs' },
    { kind: 'unknown' },
    { editor: { url: value } },
  ]) {
    expect(() => parseMixedWorkspace(json([{ ...api, ...field } as MixedApp]))).toThrow();
  }
  expect(() =>
    parseMixedWorkspace(json([api, { ...api, id: 'extra', root: 'North/API/child' }])),
  ).toThrow(/disjoint/);
  expect(() => parseMixedWorkspace(json([api, { ...api, root: 'other' }]))).toThrow(/unique/);
  expect(mixedId('North/API')).toBe('north-api');
  expect(mixedId('42')).toMatch(/^app-42-/);
});

it('rejects direct service members and linked roots even when the registry names them', async () => {
  const root = await fixture();
  const register = async (path: string) => {
    await writeFile(join(root, manifest), json([{ id: 'child', kind: 'api', root: path }]));
    return discoverWorkspaceApps(root);
  };
  await expect(register('services/shop/apps/api')).rejects.toThrow(/boundary/);
  await symlink(join(root, 'south/api'), join(root, 'linked'), 'junction');
  await expect(register('linked')).rejects.toThrow();
});
