import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type * as os from 'node:os';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { getRequestListener } from '@hono/node-server';
import { expect, it, onTestFinished, vi } from 'vitest';
import { digest } from '../src/backend/modules/files.js';
import { inspectPublisherPackage } from '../src/backend/modules/portable/publisher.js';
import { serialize } from '../src/backend/modules/portable/archive/format.js';
import {
  downloadRegistryModule,
  inspectRegistryModule,
} from '../src/backend/modules/registry/index.js';

let home = '';
vi.mock('node:os', async (load) => ({
  ...(await load<typeof os>()),
  homedir: () => home,
}));

const name = '@shop/orders';
const version = '1.2.3';
const feature = 'src/features/orders';
const archive = serialize(
  {
    feature,
    manifest: {
      schemaVersion: 1,
      name,
      version,
      targets: [{ target: 'typescript', requires: [] }],
      dependencies: [],
      permissions: [],
      resources: [],
      setup: [],
      files: [{ path: feature + '/orders.test.ts', sha256: digest('review') }],
    },
    notices: ['SPDX-License-Identifier: MIT'],
  },
  ['review'],
);

async function fixture(implementation: 'static' | 'service' = 'static') {
  home = await realpath(await mkdtemp(join(tmpdir(), 'sj-registry-')));
  onTestFinished(() => rm(home, { recursive: true, force: true }));
  const project = join(home, 'checkout');
  await mkdir(project);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const token = 'only-this-registry';
  const registryId = implementation;
  const discovery = { schemaVersion: 1, registryId };
  const metadata = {
    ...discovery,
    name,
    version,
    bytes: Buffer.byteLength(archive.source),
    sha256: archive.sha256,
    revoked: false,
    expiresAt: Date.now() + 60000,
  };
  function envelope() {
    const data = Buffer.from(JSON.stringify(metadata));
    return {
      payload: data.toString('base64'),
      signature: sign(null, data, privateKey).toString('base64'),
    };
  }
  const calls: string[] = [];
  const files = new Map([
    ['/registry/discovery', () => JSON.stringify(discovery)],
    ['/registry/v1/metadata?name=%40shop%2Forders&version=1.2.3', () => JSON.stringify(envelope())],
    [
      '/registry/v1/archive?name=%40shop%2Forders&version=1.2.3&sha256=' + archive.sha256,
      () => archive.source,
    ],
  ]);
  const service = new Hono();
  service.use('*', async (c, next) => {
    calls.push(c.req.path);
    if (c.req.header('Authorization') !== 'Bearer ' + token) return c.text('denied', 403);
    if (
      c.req.path.startsWith('/registry/v1/') &&
      (c.req.query('name') !== name || c.req.query('version') !== version)
    )
      return c.notFound();
    await next();
  });
  service.get('/registry/discovery', (c) => c.json(discovery));
  service.get('/registry/v1/metadata', (c) => c.json(envelope()));
  service.get('/registry/v1/archive', (c) =>
    c.req.query('sha256') === archive.sha256 ? c.text(archive.source) : c.notFound(),
  );
  const listener = getRequestListener(service.fetch);
  const server =
    implementation === 'static'
      ? createServer((req, res) => {
          calls.push(req.url!);
          const file = files.get(req.url!);
          if (!file) res.writeHead(404);
          res.end(file?.());
        })
      : createServer((req, res) => {
          void listener(req, res);
        });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test address.');
  const selection = {
    origin: 'http://127.0.0.1:' + address.port,
    registryId,
    name,
    version,
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    ...(implementation === 'service' && { token }),
  };
  const download = { ...selection, output: 'orders.sjm', sha256: archive.sha256 };
  return { project, selection, download, calls, metadata, files, envelope };
}

it.each(['static', 'service'] as const)(
  'conforms to registry v1 with %s storage',
  async (implementation) => {
    const { project, selection, calls, metadata, download } = await fixture(implementation);
    expect(await inspectRegistryModule(project, selection)).toEqual(metadata);
    expect(calls).toHaveLength(2);
    expect(await readdir(project)).toEqual([]);
    await downloadRegistryModule(project, download);
    expect(await readdir(project)).toEqual(['orders.sjm']);
    const test = {
      target: 'typescript',
      bindings: [],
      passed: true,
      ...archive.receipt.manifest.files[0],
    };
    const evidence = {
      schemaVersion: 1,
      publisher: 'shop',
      license: 'MIT',
      sha256: archive.sha256,
      state: 'active',
      tests: [test],
    };
    const check = (change: object) =>
      inspectPublisherPackage(project, 'orders.sjm', { ...evidence, ...change });
    const count = calls.length;
    expect(await check({})).toMatchObject({ ok: true, publisher: 'shop', name, version });
    for (const change of [
      { state: 'withdrawn' },
      { publisher: 'other' },
      { license: 'ISC' },
      { sha256: '0'.repeat(64) },
      { tests: [] },
      ...[
        { target: 'go' },
        { bindings: ['files'] },
        { passed: false },
        { sha256: '0'.repeat(64) },
      ].map((diff) => ({ tests: [{ ...test, ...diff }] })),
    ])
      expect(await check(change)).toMatchObject({ ok: false });
    expect(calls).toHaveLength(count);
    await downloadRegistryModule(project, { ...download, offline: true, output: 'copy.sjm' });
    expect(calls).toHaveLength(count);
    expect(await readFile(join(project, 'copy.sjm'), 'utf8')).toEqual(archive.source);
    await expect(downloadRegistryModule(project, download)).rejects.toThrow();
    metadata.revoked = true;
    await expect(inspectRegistryModule(project, selection)).rejects.toThrow(/revoked/);
    metadata.revoked = false;
    await expect(inspectRegistryModule(project, { ...selection, offline: true })).rejects.toThrow(
      /revoked/,
    );
    await expect(inspectRegistryModule(project, selection)).rejects.toThrow(/revoked/);
  },
);

it('separates signed tenant pins across credential rotation and offline selection', async () => {
  const { project, selection, metadata } = await fixture();
  const first = { ...selection, token: 'first' };
  const second = { ...selection, token: 'second' };
  Object.assign(metadata, { namespace: '1'.repeat(64) });
  const original = await inspectRegistryModule(project, first);
  Object.assign(metadata, { namespace: '2'.repeat(64), sha256: 'a'.repeat(64) });
  const other = await inspectRegistryModule(project, second);
  expect(other.sha256).not.toBe(original.sha256);
  expect(await inspectRegistryModule(project, { ...first, offline: true })).toEqual(original);
  await expect(inspectRegistryModule(project, { ...selection, offline: true })).rejects.toThrow(
    /cached/,
  );
  Object.assign(metadata, { namespace: '1'.repeat(64) });
  await expect(
    inspectRegistryModule(project, { ...selection, token: 'replacement' }),
  ).rejects.toThrow(/immutable/);
  Object.assign(metadata, { sha256: original.sha256, revoked: true });
  await expect(
    inspectRegistryModule(project, { ...selection, token: 'replacement' }),
  ).rejects.toThrow(/revoked/);
  await expect(inspectRegistryModule(project, { ...first, offline: true })).rejects.toThrow(
    /revoked/,
  );
  expect(await inspectRegistryModule(project, { ...second, offline: true })).toEqual(other);
});

it('rejects private-name misses, untrusted origins, floating releases and expired caches', async () => {
  const { project, selection, calls } = await fixture('service');
  for (const input of [
    { origin: 'http://example.org' },
    { origin: 'https://user@example.org' },
    { version: 'latest' },
  ])
    await expect(inspectRegistryModule(project, { ...selection, ...input })).rejects.toThrow();
  expect(calls).toHaveLength(0);
  await expect(
    inspectRegistryModule(project, { ...selection, name: '@shop/unknown' }),
  ).rejects.toThrow(/request failed/);
  expect(calls).toHaveLength(2);
  await inspectRegistryModule(project, selection);
  await expect(inspectRegistryModule(project, { ...selection, token: 'no' })).rejects.toThrow(
    /request failed/,
  );
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120000);
  try {
    await expect(inspectRegistryModule(project, { ...selection, offline: true })).rejects.toThrow(
      /expired/,
    );
  } finally {
    clock.mockRestore();
  }
});

it('rejects substituted, oversized, unsigned and incorrectly pinned content', async () => {
  const { project, selection, metadata, files, envelope, download } = await fixture();
  await expect(
    downloadRegistryModule(project, { ...download, sha256: '0'.repeat(64) }),
  ).rejects.toThrow(/pin/);
  const [discoveryPath, metadataPath, archivePath] = Array.from(files.keys());
  files.set(archivePath!, () => archive.source.replace('review', 'change'));
  await expect(downloadRegistryModule(project, download)).rejects.toThrow(/mismatched/);
  files.set(archivePath!, () => archive.source + 'x');
  await expect(downloadRegistryModule(project, download)).rejects.toThrow(/size/);
  metadata.sha256 = '1'.repeat(64);
  await expect(inspectRegistryModule(project, selection)).rejects.toThrow(/immutable/);
  metadata.name = '@shop/other';
  await expect(inspectRegistryModule(project, selection)).rejects.toThrow(/match/);
  files.set(metadataPath!, () => JSON.stringify({ ...envelope(), signature: 'AAAA' }));
  await expect(inspectRegistryModule(project, selection)).rejects.toThrow(/signature/);
  files.set(discoveryPath!, () => 'x'.repeat(16385));
  await expect(inspectRegistryModule(project, selection)).rejects.toThrow(/size/);
  expect(await readdir(project)).toEqual([]);
});
