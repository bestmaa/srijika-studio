import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readStaticAdmin } from '../../developer-engine/src/backend/static-admin.js';
import { writable } from '../src/static-admin/api.js';
import { runSrijikaCli } from '../src/cli.js';

let root: string;
const command = (...args: string[]) => runSrijikaCli(['backend', 'admin', 'build', root, ...args]);
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'srijika-static-')));
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});
async function configure(target: string, auth = 'builtin') {
  const recipe = {
    version: 1,
    target,
    auth,
    adapter: 'starter',
    mode: 'managed',
    database: 'sqlite',
    apps: auth === 'builtin' ? ['admin'] : [],
  };
  await writeFile(join(root, 'srijika.backend.json'), JSON.stringify(recipe));
}

it.each(['typescript', 'go', 'rust'])(
  'builds independent static files without reading %s secrets or executing the project',
  async (target) => {
    const out = join(root, 'site');
    await configure(target);
    const marker = 'private-fixture-value';
    await writeFile(join(root, '.env'), marker);
    await writeFile(
      join(root, 'srijika.server.ts'),
      "throw new Error('Project code should stay offline.');",
    );
    vi.stubEnv('DATABASE_URL', marker);
    vi.stubEnv('SRIJIKA_EDITOR_TOKEN', marker);
    const brand = 'Demo </title> & Studio';
    expect(await command('--out', out, '--mount', '/ops/desk', '--brand', brand)).toBe(0);
    const names = (await readdir(out)).sort();
    expect(names).toEqual([
      'admin.css',
      'admin.js',
      'admin.json',
      'graph.js',
      'index.html',
      'team.js',
    ]);
    for (const file of names) {
      const data = await readFile(join(out, file), 'utf8');
      expect(data).not.toContain(marker);
      if (file !== 'admin.json') expect(data).not.toContain(brand);
    }
    const route = await readStaticAdmin(out);
    const get = (path: string, method = 'GET') =>
      route(new Request('http://localhost' + path, { method }));
    for (const path of [
      '/ops/desk',
      '/ops/desk/resources/orders?id=abc',
      '/ops/desk/graph',
      '/ops/desk/team-access',
    ]) {
      const response = get(path);
      expect(response?.headers.get('cache-control')).toContain('no-store');
      expect(response?.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
      expect(await response?.text()).toContain('src="/ops/desk/admin.js"');
    }
    expect(await get('/ops/desk/admin.json')?.json()).toEqual({
      version: 1,
      mount: '/ops/desk',
      brand,
    });
    expect(get('/ops/desk/admin.css')?.headers.get('content-type')).toContain('text/css');
    expect(await get('/ops/desk/admin.js', 'HEAD')?.text()).toBe('');
    const shell = await get('/ops/desk/admin.js')!.text();
    for (const file of ['graph.js', 'team.js']) {
      expect(shell).toContain('import("./' + file + '")');
      const path = '/ops/desk/' + file;
      expect(get(path)?.headers.get('content-type')).toContain('text/javascript');
      expect(get(path)?.headers.get('cache-control')).toContain('no-store');
      expect(await get(path)?.text()).toContain('./admin.js');
      expect(await get(path, 'HEAD')?.text()).toBe('');
      expect(get(path, 'POST')).toBeUndefined();
      expect(get('/ops/desk/nested/' + file)).toBeUndefined();
    }
    expect(shell).not.toContain('API permissions');
    expect(shell).not.toContain('Filter paths');
    expect(get('/ops/desk', 'POST')).toBeUndefined();
    for (const path of [
      '/api/orders',
      '/admin',
      '/ops/desk2',
      '/ops/desk/.env',
      '/ops/desk/%2Fapi',
      '/ops/desk/nested/admin.js',
    ])
      expect(get(path)).toBeUndefined();
    await expect(command('--out', out)).rejects.toThrow('new output directory');
    expect((await readdir(out)).sort()).toEqual(names);
  },
  30000,
);

it('rejects reserved or ambiguous mounts and custom identity before output', async () => {
  const out = join(root, 'site');
  await configure('go');
  for (const mount of [
    '/api',
    '/api/resources',
    '/readyz',
    '//site',
    '/',
    '/site/../admin',
    '/x/%2f',
    '/desk?x',
    '/x/',
    '/a b',
  ])
    await expect(command('--out', out, '--mount', mount)).rejects.toThrow('admin mount');
  await expect(command('--out', out, '--brand', 'x\ny')).rejects.toThrow('printable');
  await configure('rust', 'custom');
  await expect(command('--out', out)).rejects.toThrow('--apps admin');
  expect(await readdir(root)).toEqual(['srijika.backend.json']);
});
it('refuses an invalid or extended on-disk manifest', async () => {
  await configure('go');
  const out = join(root, 'site');
  expect(await command('--out', out)).toBe(0);
  const config = join(out, 'admin.json');
  const data: unknown = JSON.parse(await readFile(config, 'utf8'));
  expect(data).toEqual({ version: 1, mount: '/admin', brand: 'Srijika Studio' });
  await writeFile(
    config,
    JSON.stringify({ version: 1, mount: '/admin', brand: 'test', token: 'forbidden' }),
  );
  await expect(readStaticAdmin(out)).rejects.toThrow('Invalid admin.json');
});

it('offers record editing only when at least one field is writable', () => {
  const id = { type: 'uuid', read: true, write: false, nullable: false, filter: true, sort: true };
  expect(writable()).toBeUndefined();
  expect(writable({})).toBeUndefined();
  expect(writable({ id })).toBeUndefined();
  const fields = { id, note: { ...id, type: 'text', write: true } };
  expect(writable(fields)).toBe(fields);
});

it('serves a legacy four-file build and rejects missing or invalid split panels', async () => {
  await configure('typescript');
  const old = join(root, 'legacy');
  expect(await command('--out', old, '--bundle')).toBe(0);
  expect((await readdir(old)).sort()).toEqual([
    'admin.css',
    'admin.js',
    'admin.json',
    'index.html',
  ]);
  const standalone = await readFile(join(old, 'admin.js'), 'utf8');
  expect(standalone).toContain('API permissions');
  expect(standalone).not.toContain('import("./team.js")');
  await writeFile(join(old, 'team.js'), 'unrelated');
  const legacy = await readStaticAdmin(old);
  expect(legacy(new Request('http://localhost/admin/team.js'))).toBeUndefined();

  const out = join(root, 'split');
  expect(await command('--out', out)).toBe(0);
  expect((await readFile(join(out, 'admin.js'))).length).toBeLessThan(
    Buffer.byteLength(standalone),
  );
  const asset = join(out, 'team.js');
  await writeFile(asset, '');
  await expect(readStaticAdmin(out)).rejects.toThrow('Invalid static admin asset');
  await rm(asset);
  await expect(readStaticAdmin(out)).rejects.toMatchObject({ code: 'ENOENT' });
});
