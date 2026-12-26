import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { applyModules, planModules } from '../src/backend/modules/index.js';
import {
  startProjectConnection,
  approveProjectConnection,
  projectConnectionStatus,
  syncProjectInventory,
  disconnectProject,
  readConnectedRegistry,
} from '../src/backend/modules/connector/index.js';
import { deviceFixture } from './connector-fixture.js';

it('pairs a single checkout and sends only approved module metadata', async () => {
  const { root, request, home, calls, token, challenge } = await deviceFixture();
  const preview = await planModules(root, 'settings');
  await applyModules(root, 'settings', preview.planId);
  await writeFile(join(root, 'private.ts'), 'const secret = "customer-value"');
  const before = await readdir(root);
  const start = await startProjectConnection(root, request);
  expect(start.verificationUrl).toBe(request.origin + '/connect?code=ABC-123');
  expect(JSON.stringify(start)).not.toContain(challenge.deviceCode);
  expect(await projectConnectionStatus(root)).toMatchObject({ state: 'pending' });
  await expect(startProjectConnection(root, request)).rejects.toThrow(/Disconnect/);
  const paired = await approveProjectConnection(root);
  expect(JSON.stringify(paired)).not.toContain(token);
  expect(await projectConnectionStatus(root)).toMatchObject({ state: 'connected' });
  const other = join(home, 'other');
  await mkdir(other);
  expect(await projectConnectionStatus(other)).toEqual({ state: 'disconnected' });
  await expect(syncProjectInventory(other)).rejects.toThrow();
  expect(calls.map((c) => c.op)).toEqual(['start', 'exchange', 'status']);
  const inventory = await syncProjectInventory(root);
  expect(inventory.modules.some((m) => m.name === 'settings')).toBe(true);
  const posted = calls.at(-1)!.body;
  expect(posted).toEqual({ connectionId: 'first', inventory });
  for (const value of [root, 'customer-value', 'private.ts', token, 'src/', challenge.deviceCode])
    expect(JSON.stringify(posted)).not.toContain(value);
  expect(await readdir(root)).toEqual(before);
  expect(await readdir(join(home, '.srijika-network'))).toHaveLength(1);
  await expect(
    readConnectedRegistry(root, 'first', {
      origin: request.origin,
      registryId: 'shop',
      name: 'orders',
      version: '1.2.3',
      publicKey: 'bad',
    }),
  ).rejects.toThrow(/authorized/);
  expect(await disconnectProject(root)).toEqual({ state: 'disconnected', revoked: true });
  expect(await readdir(join(home, '.srijika-network'))).toEqual([]);
});

it('rejects cross-organization approval, elevated scope, expiration and a revoked grant', async () => {
  const { root, request, grant, challenge, token, handlers } = await deviceFixture();
  await startProjectConnection(root, request);
  for (const override of [
    { organizationId: 'other' },
    { scope: 'actions' },
    { projectId: 'other' },
    { expiresAt: 1 },
  ]) {
    handlers['exchange'] = () => ({ ...grant, token, ...override });
    await expect(approveProjectConnection(root)).rejects.toThrow(/Approval/);
  }
  const clock = vi.spyOn(Date, 'now').mockReturnValue(challenge.expiresAt);
  try {
    await expect(approveProjectConnection(root)).rejects.toThrow(/expired/);
  } finally {
    clock.mockRestore();
  }
  handlers['exchange'] = () => ({ ...grant, token });
  await approveProjectConnection(root);
  handlers['status'] = () => ({ revoked: true });
  await expect(syncProjectInventory(root)).rejects.toThrow(/revoked/);
  expect(await projectConnectionStatus(root)).toMatchObject({ state: 'unverified' });
});

it('forgets credentials even when offline, leaving local module planning available', async () => {
  const { root, request } = await deviceFixture();
  await startProjectConnection(root, request);
  await approveProjectConnection(root);
  vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
  expect(await projectConnectionStatus(root)).toMatchObject({ state: 'unverified' });
  expect(await disconnectProject(root)).toEqual({ state: 'disconnected', revoked: false });
  expect(await projectConnectionStatus(root)).toEqual({ state: 'disconnected' });
  expect((await planModules(root, 'settings')).planId).toHaveLength(64);
});
