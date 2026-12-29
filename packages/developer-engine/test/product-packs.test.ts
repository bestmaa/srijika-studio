import { link, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  parseProductPack,
  parseProductPackJson,
  productPackDigest,
  resolveProductPack,
} from '../src/product-packs/index.js';
import { archives, manifestOf, sample, save, temporary } from './product-packs-fixture.js';

const bindings = ['builtin'];
const resolve = (root: string) => resolveProductPack(root, 'pack.json', { bindings });

it('matches the portable pack fixture and its exact canonical digest independent of field order', async () => {
  const read = (suffix: string) =>
    readFile(new URL('./fixtures/pack-v1.' + suffix, import.meta.url), 'utf8');
  const manifest = parseProductPackJson(await read('json'));
  const expected = (await read('sha256')).trim();
  expect(productPackDigest(manifest)).toBe(expected);
  const reversed = {
    blueprint: manifest.blueprint,
    version: manifest.version,
    modules: [...manifest.modules]
      .reverse()
      .map(({ digest, version, name }) => ({ digest, version, name })),
    name: manifest.name,
    schemaVersion: 1,
  };
  expect(productPackDigest(reversed)).toBe(expected);
  expect(reversed.modules[0]!.name).toBe('@shop/core');
  expect(parseProductPack(reversed)).toEqual(manifest);
});

it('resolves an offline pack in dependency order without extracting code or changing existing archives', async () => {
  const root = await temporary();
  await save(root);
  await writeFile(join(root, 'legacy.sjm'), 'unrelated archive');
  const before = await readdir(root);
  const result = await resolve(root);
  expect(result).toMatchObject({
    target: 'typescript',
    bindings,
    order: ['core', '@shop/cart'],
    digest: productPackDigest(manifestOf()),
  });
  expect(result.archives.map((a) => a.path)).toEqual([
    archives[1]!.sha256 + '.sjm',
    archives[0]!.sha256 + '.sjm',
  ]);
  expect(result.archives[0]!.contents[0]).toMatch(/unexecuted/);
  expect(await readdir(root)).toEqual(before);
  await expect(
    resolveProductPack(root, 'pack.json', { bindings, sha256: '0'.repeat(64) }),
  ).rejects.toThrow(/trusted/);
  await expect(
    resolveProductPack(root, 'pack.json', { bindings, target: 'python' }),
  ).rejects.toThrow(/support/);
  await expect(resolveProductPack(root, 'pack.json')).rejects.toThrow(/binding/);
  await expect(
    resolveProductPack(root, 'pack.json', { bindings: ['unrecognized'] }),
  ).rejects.toThrow(/bindings/);
});

it('requires every blueprint pin, effective runtime bindings and the exact transitive closure', async () => {
  const root = await temporary();
  const blueprint = {
    schemaVersion: 1,
    blueprint: 'commerce',
    target: 'typescript',
    bindings,
    modules: [{ name: '@shop/cart', version: '1.0.0' }],
  } as const;
  const manifest = parseProductPack({ ...manifestOf(), blueprint });
  await save(root, archives, manifest);
  await expect(resolve(root)).resolves.toMatchObject({ order: ['core', '@shop/cart'] });
  await expect(resolveProductPack(root, 'pack.json')).rejects.toThrow(/blueprint/);
  await expect(resolveProductPack(root, 'pack.json', { target: 'go', bindings })).rejects.toThrow(
    /blueprint/,
  );
  await save(
    root,
    archives,
    parseProductPack({ ...manifest, blueprint: { ...blueprint, bindings: [] } }),
  );
  await expect(resolve(root)).rejects.toThrow(/binding/);
  expect(() =>
    parseProductPack({
      ...manifest,
      blueprint: { ...blueprint, modules: [{ name: 'core', version: '1.2.3' }] },
    }),
  ).toThrow(/direct/);
  const extra = [...archives, sample('spare')];
  await save(root, extra, parseProductPack({ ...manifestOf(extra), blueprint }));
  await expect(resolve(root)).rejects.toThrow(/closure/);
});

it('rejects forged names, versions, missing files, unexpected release bytes and partial closures', async () => {
  const root = await temporary();
  await save(root, [], manifestOf());
  await expect(resolve(root)).rejects.toThrow();
  await save(root, [archives[0]!]);
  await expect(resolve(root)).rejects.toThrow(/missing/);
  for (const changes of [{ name: 'renamed' }, { version: '1.1.0' }]) {
    const manifest = manifestOf();
    Object.assign(manifest.modules[0]!, changes);
    await save(root, archives, manifest);
    await expect(resolve(root)).rejects.toThrow(/identity/);
  }
  await save(root);
  const archive = archives[0]!;
  await writeFile(
    join(root, archive.sha256 + '.sjm'),
    archive.source.replace('unexecuted', 'altered'),
  );
  await expect(resolve(root)).rejects.toThrow(/archive/);
  await writeFile(
    join(root, archive.sha256 + '.sjm'),
    sample('@shop/cart', ['core'], 'different').source,
  );
  await expect(resolve(root)).rejects.toThrow(/digest/);
});

it('rejects cycles, overlapping owners and excessive file counts', async () => {
  const root = await temporary();
  await save(root, [sample('one', ['two']), sample('two', ['one'])]);
  await expect(resolve(root)).rejects.toThrow(/cycle/);
  await save(root, [sample('one'), sample('two', [], 'ONE')]);
  await expect(resolve(root)).rejects.toThrow(/ownership/);
  await save(
    root,
    Array.from({ length: 8 }, (_, i) => sample('batch' + i, [], 'batch' + i, 512)),
  );
  await expect(resolve(root)).rejects.toThrow(/4096/);
});

it('rejects ambiguous JSON, duplicate pins, active data and invalid pack identities', () => {
  const pack = manifestOf();
  expect(() =>
    parseProductPackJson(JSON.stringify(pack).replace('"name":', '"\\u006eame":"first","name":')),
  ).toThrow(/Duplicate/);
  for (const change of [
    { name: '../pack' },
    { version: '^1.0.0' },
    { schemaVersion: 2 },
    { modules: [] },
    { modules: [...pack.modules, ...pack.modules] },
    { modules: Array.from({ length: 129 }, (_, i) => ({ ...pack.modules[0], name: 'pin' + i })) },
    { modules: [{ ...pack.modules[0], digest: 'a'.repeat(63) }] },
    { modules: [{ ...pack.modules[0], version: 'latest' }] },
    { command: 'do not run' },
  ])
    expect(() => parseProductPack({ ...pack, ...change })).toThrow();
  let read = false;
  expect(() =>
    parseProductPack({
      ...pack,
      get version() {
        read = true;
        return '1.0.0';
      },
    }),
  ).toThrow();
  expect(read).toBe(false);
});

it('contains paths and refuses hard-linked or symlinked inputs', async () => {
  const root = await temporary();
  await save(root);
  for (const path of ['../pack.json', 'folder/../pack.json', join(root, 'pack.json'), 'pack.sjm'])
    await expect(resolveProductPack(root, path, { bindings })).rejects.toThrow(/relative/);
  await link(join(root, 'pack.json'), join(root, 'alias.json'));
  await expect(resolve(root)).rejects.toThrow(/unlinked/);
  const external = await temporary();
  await save(external);
  await symlink(external, join(root, 'outside'), 'junction');
  await expect(resolveProductPack(root, 'outside/pack.json', { bindings })).rejects.toThrow();
  if (process.platform !== 'win32') {
    await symlink(join(external, 'pack.json'), join(root, 'outside.json'), 'file');
    await expect(resolveProductPack(root, 'outside.json', { bindings })).rejects.toThrow();
  }
});
