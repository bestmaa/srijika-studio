import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdir, readdir, writeFile, readFile } from 'node:fs/promises';
import type * as os from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { sourceRevision } from '../src/backend/modules/connector/inventory.js';
import { SrijikaProjectFileSystem } from '../src/project-filesystem.js';
import { initializeBackend } from '../src/backend/database.js';
import { processProductPack } from '../src/pack-lifecycle/device.js';
import { localState } from '../src/backend/modules/connector/session.js';
import {
  downloadProductPack,
  resolveProductPack,
  productPackDigest,
  nextProductPackIntent,
  claimProductPackIntent,
  planProductPackIntent,
  receiptProductPackIntent,
  type ProductPackIntent,
} from '../src/product-packs/index.js';
import { archives, manifestOf, temporary } from './product-packs-fixture.js';

let home = '';
vi.mock('node:os', async (load) => ({ ...(await load<typeof os>()), homedir: () => home }));

async function fixture() {
  home = await temporary();
  const root = join(home, 'checkout');
  await mkdir(root);
  const origin = 'https://registry.example';
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const discovery = { schemaVersion: 1, registryId: 'market' };
  const manifest = manifestOf();
  const sha256 = productPackDigest(manifest);
  const grant = {
    scope: 'actions',
    connectionId: 'device',
    projectId: 'shop',
    organizationId: 'owner',
    expiresAt: Date.now() + 60000,
  };
  const token = 'x'.repeat(40);
  const local = await localState(root);
  await local.store.save(local.file, JSON.stringify({ origin, ...grant, token }));
  const options = {
    origin,
    registryId: 'market',
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    sha256,
    manifest,
    bindings: ['builtin'],
  };
  const intent: ProductPackIntent = {
    id: 'operation',
    packId: 'market-pack',
    project: 'shop',
    device: 'device',
    kind: 'install',
    revision: 'a'.repeat(64),
    name: manifest.name,
    version: manifest.version,
    packDigest: sha256,
    previousDigest: null,
    planId: null,
    fileCount: null,
    migrationDigest: null,
    migrationApproved: false,
    expiresAt: grant.expiresAt,
    state: 'queued',
    receipt: null,
  };
  const wire = {
    deny: '',
    revoked: false,
    reply: { intent, manifest } as unknown,
    ack: { id: intent.id } as unknown,
  };
  const sent: { operation: string; payload: unknown }[] = [];
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    const uri = new URL(url);
    if (
      uri.origin !== origin ||
      new Headers(init.headers).get('Authorization') !== 'Bearer ' + token
    )
      return new Response('private response ' + token, { status: 403 });
    if (uri.pathname.startsWith('/api/connector/v1/')) {
      const operation = uri.pathname.split('/').at(-1)!;
      if (typeof init.body !== 'string') throw new Error('Expected a JSON request.');
      sent.push({ operation, payload: JSON.parse(init.body) as unknown });
      if (operation === 'status') return Response.json(grant);
      if (operation === 'claim-pack' && intent.state === 'approved')
        return Response.json({ id: intent.id, migrationDigest: intent.migrationDigest });
      return Response.json(operation === 'next-pack' ? wire.reply : wire.ack);
    }
    if (uri.pathname === '/registry/discovery') return Response.json(discovery);
    const name = uri.searchParams.get('name');
    const archive = archives.find((a) => a.receipt.manifest.name === name);
    if (!archive || wire.deny === name)
      return new Response('private response ' + token, { status: 403 });
    if (uri.pathname === '/registry/v1/archive') return new Response(archive.source);
    const bytes = Buffer.from(
      JSON.stringify({
        ...discovery,
        name,
        version: archive.receipt.manifest.version,
        bytes: Buffer.byteLength(archive.source),
        sha256: archive.sha256,
        expiresAt: grant.expiresAt,
        revoked: wire.revoked,
      }),
    );
    return Response.json({
      payload: bytes.toString('base64'),
      signature: sign(null, bytes, privateKey).toString('base64'),
    });
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  return { root, token, options, wire, intent, sent };
}

it('stages every signed release and retains an offline pack, without persisting credentials in the checkout', async () => {
  const { root, token, options } = await fixture();
  const path = 'packs/pack.json';
  const downloaded = await downloadProductPack(root, path, { ...options, token });
  expect(downloaded.order).toEqual(['core', '@shop/cart']);
  expect(
    await resolveProductPack(root, path, { bindings: options.bindings, sha256: options.sha256 }),
  ).toEqual(downloaded);
  const files = await readdir(join(root, 'packs'));
  expect(files).toHaveLength(3);
  for (const file of files)
    expect(await readFile(join(root, 'packs', file), 'utf8')).not.toContain(token);
  const { manifest, ...request } = options;
  expect(manifest.name).toBe('@shop/starter');
  expect(await downloadProductPack(root, path, { ...request, device: 'device' })).toEqual(
    downloaded,
  );
});

it('does not leave partial packs on a denied dependency or overwrite a different sibling', async () => {
  const { root, wire, token, options } = await fixture();
  const run = () => downloadProductPack(root, 'pack.json', { ...options, token });
  wire.deny = 'core';
  await expect(run()).rejects.toThrow(/^Remote request failed/);
  expect(await readdir(root)).toEqual([]);
  wire.deny = '';
  const destination = join(root, archives[1]!.sha256 + '.sjm');
  await writeFile(destination, 'changed');
  await expect(run()).rejects.toThrow(/replace/);
  expect(await readdir(root)).toHaveLength(1);
  expect(await readFile(destination, 'utf8')).toBe('changed');
});

it('rejects revoked releases, wrong digests and ambiguous or mismatched authorization', async () => {
  const { root, options, wire, token } = await fixture();
  const download = (extra: Partial<typeof options> & { token?: string; device?: string }) =>
    downloadProductPack(root, 'pack.json', { ...options, ...extra });
  await expect(download({})).rejects.toThrow(/token/);
  await expect(download({ token, device: 'device' })).rejects.toThrow(/one registry/);
  await expect(download({ device: 'other' })).rejects.toThrow(/authorized/);
  await expect(download({ device: 'device', origin: 'https://elsewhere.example' })).rejects.toThrow(
    /origin/,
  );
  await expect(download({ token, sha256: '0'.repeat(64) })).rejects.toThrow(/digest/);
  wire.revoked = true;
  await expect(download({ token })).rejects.toThrow(/revoked/);
  expect(await readdir(root)).toEqual([]);
});

it('binds connector requests to the device, project, revision, approved plan and separate migration', async () => {
  const { root, wire, intent, sent } = await fixture();
  const { id, project, revision, packDigest } = intent;
  const selection = { connectionId: 'device', id, project, revision, packDigest };
  const plan = { planId: 'b'.repeat(64), fileCount: 2, migrationDigest: 'c'.repeat(64) };
  expect((await nextProductPackIntent(root)).intent).toEqual(intent);
  await planProductPackIntent(root, intent, plan);
  expect(sent.at(-1)).toEqual({ operation: 'plan-pack', payload: { ...selection, ...plan } });
  const approved: ProductPackIntent = { ...intent, ...plan, state: 'approved' };
  await expect(claimProductPackIntent(root, approved)).rejects.toThrow(/separate/);
  approved.migrationApproved = true;
  wire.ack = { id, migrationDigest: plan.migrationDigest };
  expect(await claimProductPackIntent(root, approved)).toEqual(wire.ack);
  const claim = { ...selection, planId: plan.planId };
  expect(sent.at(-1)).toEqual({ operation: 'claim-pack', payload: claim });
  wire.ack = { id };
  const receipt = {
    outcome: 'applied' as const,
    resultRevision: 'd'.repeat(64),
    recoveryDigest: null,
  };
  await receiptProductPackIntent(root, approved, receipt);
  expect(sent.at(-1)).toEqual({ operation: 'receipt-pack', payload: { ...claim, ...receipt } });
  await expect(
    receiptProductPackIntent(root, approved, { ...receipt, resultRevision: revision }),
  ).rejects.toThrow(/outcome/);
});

it('rejects stale, misbound and malformed replies and accepts only receipt recovery after claim', async () => {
  const { root, wire, intent, options } = await fixture();
  for (const change of [
    { project: 'other' },
    { device: 'other' },
    { expiresAt: 1 },
    { packDigest: 'e'.repeat(64) },
    { name: 'swap' },
    { planId: 'a'.repeat(64) },
  ]) {
    wire.reply = { intent: { ...intent, ...change }, manifest: options.manifest };
    await expect(nextProductPackIntent(root)).rejects.toThrow();
  }
  wire.reply = { intent: null };
  expect(await nextProductPackIntent(root)).toEqual({ intent: null });
  const recovery: ProductPackIntent = {
    ...intent,
    planId: 'b'.repeat(64),
    state: 'applying',
    expiresAt: 1,
    fileCount: 2,
  };
  wire.reply = { intent: recovery };
  expect(await nextProductPackIntent(root)).toEqual(wire.reply);
  await expect(claimProductPackIntent(root, recovery)).rejects.toThrow();
  wire.ack = { id: 'wrong' };
  await expect(
    receiptProductPackIntent(root, recovery, {
      outcome: 'interrupted',
      resultRevision: null,
      recoveryDigest: null,
    }),
  ).rejects.toThrow(/acknowledgement/);
});
it('downloads a signed selection, waits for exact consent and reports one applied revision', async () => {
  const { root, options, intent, sent, wire } = await fixture();
  await initializeBackend(root, 'sqlite');
  const fs = await SrijikaProjectFileSystem.open(root);
  intent.revision = await sourceRevision(fs);
  const preview = await processProductPack(root, options);
  if (preview.status !== 'planned') throw new Error('Expected a queued plan');
  expect(sent.at(-1)?.operation).toBe('plan-pack');
  expect(await sourceRevision(fs)).toBe(intent.revision);
  const planId = preview.plan.planId!;
  Object.assign(intent, { planId, fileCount: preview.plan.files.length, state: 'approved' });
  await expect(processProductPack(root, { ...options, apply: 'x'.repeat(64) })).rejects.toThrow(
    /approvals/,
  );
  expect(sent.some((s) => s.operation === 'claim-pack')).toBe(false);
  const result = await processProductPack(root, { ...options, apply: planId });
  expect(result).toMatchObject({ status: 'applied', resultRevision: await sourceRevision(fs) });
  expect(sent.at(-1)).toMatchObject({
    operation: 'receipt-pack',
    payload: { outcome: 'applied', planId },
  });
  await expect(processProductPack(root, { ...options, apply: planId })).rejects.toThrow(
    /revision changed/,
  );
  wire.reply = { intent: { ...intent, state: 'applying' } };
  expect((await processProductPack(root, options)).status).toBe('review-interruption');
  expect((await processProductPack(root, { ...options, interrupt: planId })).status).toBe(
    'interrupted',
  );
  expect(sent.filter((s) => s.operation === 'claim-pack')).toHaveLength(1);
}, 30000);
