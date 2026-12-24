import { extensionSupport } from '../../packages/developer-engine/src/extension-runtime';
import { projectProviders } from '../../packages/developer-engine/src/project-providers';
import { createHash } from 'node:crypto';
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import {
  resolveExtension,
  listInstalledExtensions,
  previewExtensionChange,
  applyExtensionChange,
  type ExtensionChange,
  type ExtensionPin,
  type ExtensionSource,
} from '../../packages/developer-engine/src/extension-registry';

const first = Buffer.from('throw new Error("Discovery ran the module");');
const second = Buffer.from('export const version = 2;');
const id = 'sample';
function pin(bytes = first, version = '1.0.0'): ExtensionPin {
  return {
    manifest: { protocol: 1, id, version, capabilities: ['context'] },
    mode: 'trusted-js',
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}
const local = { kind: 'local', file: '' } satisfies ExtensionSource;
const rollback: ExtensionChange = { action: 'rollback', id };
const remove: ExtensionChange = { action: 'remove', id };
let base: string, root: string, lock: string;
beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'srijika-registry-')));
  root = join(base, 'project');
  lock = join(root, 'srijika.extensions.lock.json');
  await mkdir(root);
  local.file = join(base, 'private-source.mjs');
  await writeFile(local.file, first);
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

async function change(input = pin(), source: ExtensionSource = local): Promise<ExtensionChange> {
  return { action: 'install', package: await resolveExtension(root, input, source) };
}
async function approved(input: ExtensionChange) {
  const report = await previewExtensionChange(root, input);
  return applyExtensionChange(root, input, report.review);
}

it('installs exact local bytes offline and lists without loading or contacting a registry', async () => {
  expect(await listInstalledExtensions(root)).toEqual([]);
  await expect(resolveExtension(root, pin())).rejects.toThrow(/offline/);
  const request = await change();
  const preview = await previewExtensionChange(root, request);
  expect(preview).toMatchObject({
    current: null,
    action: 'install',
    next: { module: 'extensions/sample/' + pin().sha256 + '.mjs' },
  });
  expect(await readdir(root)).toEqual([]);
  await expect(applyExtensionChange(root, request, '')).rejects.toThrow(/review/);
  expect(await readdir(root)).toEqual([]);
  await approved(request);
  await unlink(local.file);
  expect(await listInstalledExtensions(root)).toEqual([
    { current: preview.next, previous: null, available: true },
  ]);
  expect(await resolveExtension(root, pin())).toMatchObject({ origin: 'cache', bytes: first });
  const text = await readFile(lock, 'utf8');
  expect(text).not.toContain('private-source');
  expect(text).not.toContain('Discovery ran');
  expect(text).not.toContain(base);
  if (process.platform !== 'win32') {
    expect((await stat(lock)).mode & 0o077).toBe(0);
    expect((await stat(join(root, preview.next!.module))).mode & 0o077).toBe(0);
  }
});

it('reviews permission and capability changes, binds the pin and restores a verified previous module offline', async () => {
  const v1 = (await approved(await change())).report.next!;
  const upgrade = pin(second, '2.0.0');
  upgrade.manifest.permissions = ['read'];
  upgrade.manifest.capabilities = ['build'];
  const pkg = await resolveExtension(root, upgrade, {
    kind: 'private',
    read: () => Promise.resolve(second),
  });
  const request: ExtensionChange = { action: 'install', package: pkg };
  const preview = await previewExtensionChange(root, request);
  expect(preview).toMatchObject({
    action: 'upgrade',
    current: v1,
    permissions: { added: ['read'], removed: [] },
    capabilities: { added: ['build'], removed: ['context'] },
  });
  pkg.pin.manifest.permissions = [];
  await expect(applyExtensionChange(root, request, preview.review)).rejects.toThrow(/review/);
  pkg.pin.manifest.permissions = ['read'];
  pkg.bytes[0] = 0;
  await expect(applyExtensionChange(root, request, preview.review)).rejects.toThrow(/integrity/);
  pkg.bytes = second;
  await applyExtensionChange(root, request, preview.review);
  const back = await previewExtensionChange(root, rollback);
  expect(back).toMatchObject({
    current: preview.next,
    next: v1,
    permissions: { removed: ['read'] },
  });
  await writeFile(join(root, v1.module), 'tampered');
  await expect(applyExtensionChange(root, rollback, back.review)).rejects.toThrow(/integrity/);
  await writeFile(join(root, v1.module), first);
  await applyExtensionChange(root, rollback, back.review);
  expect((await listInstalledExtensions(root))[0]?.current).toEqual(v1);
  expect((await resolveExtension(root, pin())).bytes).toEqual(first);
  expect((await approved(remove)).retained).toEqual([]);
  expect(await listInstalledExtensions(root)).toEqual([]);
  expect(await readdir(join(root, 'extensions', id))).toEqual([]);
});

it('rejects incompatible releases, unpinned versions and unavailable or corrupt sources without rewriting state', async () => {
  await approved(await change());
  const original = await readFile(lock);
  const read = vi.fn(() => Promise.reject(new Error('private-host: private-auth')));
  const source: ExtensionSource = { kind: 'private', read };
  const next = pin(second, '2.0.0');
  for (const fields of [
    { protocol: 2 },
    { version: '^1.1.0' },
    { permissions: ['network'] },
    { id: '../x' },
  ])
    await expect(
      change({ ...next, manifest: { ...next.manifest, ...fields } } as ExtensionPin, source),
    ).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
  await expect(change(next, source)).rejects.toThrow(/^Extension source unavailable\.$/);
  expect(read).toHaveBeenCalledTimes(1);
  await expect(change(next, local)).rejects.toThrow(/integrity/);
  await writeFile(local.file, second);
  await expect(previewExtensionChange(root, await change(pin(second)))).rejects.toThrow(/newer/);
  await expect(previewExtensionChange(root, await change(pin(second, '0.9.9')))).rejects.toThrow(
    /newer/,
  );
  expect(await readFile(lock)).toEqual(original);
});

it('serializes two writers and refuses approvals copied across roots or stale lockfiles', async () => {
  const request = await change();
  const preview = await previewExtensionChange(root, request);
  await expect(applyExtensionChange(base, request, preview.review)).rejects.toThrow(/review/);
  const results = await Promise.allSettled(
    [1, 2].map(() => applyExtensionChange(root, request, preview.review)),
  );
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  const old = await previewExtensionChange(root, remove);
  await writeFile(lock, (await readFile(lock, 'utf8')) + ' ');
  await expect(applyExtensionChange(root, remove, old.review)).rejects.toThrow(/review/);
  await writeFile(lock, '{"version":1,"entries":[],"source":"private"}');
  await expect(listInstalledExtensions(root)).rejects.toThrow(/lock/);
});

it('requires provider unregistration and keeps altered files during removal', async () => {
  const item = (await approved(await change())).report.next!;
  const config = join(root, 'srijika.providers.json');
  await writeFile(
    config,
    JSON.stringify({
      version: 1,
      project: 'demo',
      providers: [
        { manifest: item.pin.manifest, mode: item.pin.mode, module: item.module, sources: [] },
      ],
    }),
  );
  await expect(previewExtensionChange(root, remove)).rejects.toThrow(/Unregister/);
  await unlink(config);
  const file = join(root, item.module);
  await writeFile(file, 'replaced');
  await expect(resolveExtension(root, pin(), local)).rejects.toThrow(/integrity/);
  expect((await approved(remove)).retained).toEqual([item.module]);
  expect(await readFile(file, 'utf8')).toBe('replaced');
});

it('checks source format, project rules and file links before accepting or disclosing private data', async () => {
  const request = await change();
  const preview = await previewExtensionChange(root, request);
  await writeFile(
    join(root, 'srijika.disclosure.json'),
    JSON.stringify({ version: 1, excludeText: [id] }),
  );
  await expect(applyExtensionChange(root, request, preview.review)).rejects.toThrow(/withheld/);
  const read = vi.fn(() => Promise.resolve(second));
  await expect(change(pin(), { kind: 'private', read })).rejects.toThrow(/withheld/);
  expect(read).not.toHaveBeenCalled();
  await unlink(join(root, 'srijika.disclosure.json'));
  await expect(change({ ...pin(), mode: 'wasm' })).rejects.toThrow(/header/);
  const wasm = Buffer.from('0061736d01000000', 'hex');
  await writeFile(local.file, wasm);
  const module = (await approved(await change({ ...pin(wasm), mode: 'wasm' }))).report.next!;
  expect(module.module).toMatch(/\.wasm$/);
  await link(join(root, module.module), join(base, 'other'));
  await expect(listInstalledExtensions(root)).rejects.toThrow(/shared/);
});

it.skipIf(process.platform === 'win32')(
  'rejects linked package directories and lockfiles',
  async () => {
    await symlink(base, join(root, 'extensions'));
    await expect(change()).rejects.toThrow(/symbolic/);
    await symlink(local.file, lock);
    await expect(listInstalledExtensions(root)).rejects.toThrow(/symbolic/);
  },
);

it('requests only the exact private pin on a miss and measures cold and cached resolution', async () => {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(req.url ?? '');
    res.end(second);
  });
  await new Promise<void>((done, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', done),
  );
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected local address');
    const url = 'http://127.0.0.1:' + address.port;
    const source: ExtensionSource = {
      kind: 'private',
      async read(key, signal) {
        expect(Object.keys(key).sort()).toEqual(['id', 'sha256', 'version']);
        const response = await fetch(url + '/' + key.id + '/' + key.version + '/' + key.sha256, {
          signal,
          redirect: 'error',
        });
        return new Uint8Array(await response.arrayBuffer());
      },
    };
    const next = pin(second, '2.0.0');
    const start = performance.now();
    const input = await change(next, source);
    const coldMs = performance.now() - start;
    expect(requests).toEqual(['/sample/2.0.0/' + next.sha256]);
    await approved(input);
    const cached = performance.now();
    const count = 10;
    for (let n = 0; n < count; n++)
      expect((await resolveExtension(root, next, source)).origin).toBe('cache');
    const cachedMs = (performance.now() - cached) / count;
    expect(await listInstalledExtensions(root)).toHaveLength(1);
    expect(requests).toHaveLength(1);
    expect(await readFile(lock, 'utf8')).not.toContain('127.0.0.1');
    if (process.env['SRIJIKA_REGISTRY_BENCHMARK'])
      console.log({ coldMs, cachedMs, coldRequests: 1, cachedRequests: requests.length - 1 });
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
});

it('bounds the lock and the source, and reviews pruning outside the rollback window', async () => {
  const v1 = (await approved(await change())).report.next!;
  const v2 = await approved(await change(pin(first, '2.0.0')));
  expect(v2.report.remove).toEqual([]);
  await writeFile(local.file, second);
  const v3 = await approved(await change(pin(second, '3.0.0')));
  expect(v3.report.remove).toEqual([]);
  const v4 = await approved(await change(pin(second, '4.0.0')));
  expect(v4.report.remove.map((row) => row.module)).toEqual([v1.module]);
  expect(await readdir(join(root, 'extensions', id))).toEqual([pin(second).sha256 + '.mjs']);
  const tooLarge = Buffer.alloc(1024 * 1024 + 1, 32);
  await expect(
    change(pin(tooLarge), { kind: 'private', read: () => Promise.resolve(tooLarge) }),
  ).rejects.toThrow(/1 MiB/);
  const entries = Array.from({ length: 33 }, (_, i) => ({
    current: { ...pin(), manifest: { ...pin().manifest, id: 'item' + i } },
  }));
  await writeFile(lock, JSON.stringify({ version: 1, entries }));
  await expect(listInstalledExtensions(root)).rejects.toThrow(/lock/);
});

it('restores a working project provider with a separate registration and run approval', async () => {
  const host = projectProviders(root);
  const selection = { name: 'sample.test', subject: 'items' };
  async function activate(expected: boolean) {
    const { current } = (await listInstalledExtensions(root))[0]!;
    const row = {
      manifest: current.pin.manifest,
      mode: current.pin.mode,
      module: current.module,
      sources: [],
    };
    await writeFile(
      join(root, 'srijika.providers.json'),
      JSON.stringify({ version: 1, project: 'market', providers: [row] }),
    );
    expect((await host.list())[0]?.version).toBe(current.pin.manifest.version);
    const plan = await host.preview(selection);
    expect(plan.module).toBe(current.module);
    if ((await extensionSupport()).supported)
      expect((await host.run(selection, { approval: plan.planId })).passed).toBe(expected);
  }
  async function install(version: string, passed: number) {
    const bytes = Buffer.from(
      'export default () => ({status:"ok",output:{kind:"test",passed:' +
        passed +
        ',failed:' +
        (1 - passed) +
        ',skipped:0}});',
    );
    const input = pin(bytes, version);
    input.manifest.capabilities = ['test'];
    await writeFile(local.file, bytes);
    await approved(await change(input));
  }
  await install('1.0.0', 1);
  expect(await host.list()).toEqual([]);
  await activate(true);
  await install('2.0.0', 0);
  expect((await host.list())[0]?.version).toBe('1.0.0');
  await activate(false);
  await approved(rollback);
  expect((await host.list())[0]?.version).toBe('2.0.0');
  await activate(true);
}, 30000);
