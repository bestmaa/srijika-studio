import { appendFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  approveProjectConnection,
  disconnectProject,
  processProjectIntent,
  startProjectConnection,
  syncProjectInventory,
} from '../src/backend/modules/connector/index.js';
import { deviceFixture } from './connector-fixture.js';

async function queued() {
  const fixture = await deviceFixture('actions');
  const { root, request, handlers, grant } = fixture;
  await startProjectConnection(root, request);
  await approveProjectConnection(root);
  const { revision } = await syncProjectInventory(root);
  const { organizationId, projectId, connectionId, expiresAt } = grant;
  const intent = {
    id: 'action-1',
    organizationId,
    projectId,
    connectionId,
    expiresAt,
    revision,
    action: 'install',
    name: 'settings',
    planId: null as string | null,
  };
  const receipts: Record<string, unknown>[] = [];
  handlers['next'] = () => ({ intent });
  handlers['confirm'] = (body) => ({
    ok: JSON.stringify(body['intent']) === JSON.stringify(intent),
  });
  handlers['receipt'] = (body) => {
    receipts.push(body);
    return { ok: true };
  };
  const approve = async () => {
    const result = await processProjectIntent(root);
    if (!result.planId) throw new Error('Missing local preview.');
    intent.planId = result.planId;
    return result.planId;
  };
  return { ...fixture, intent, receipts, approve };
}

it('previews locally, checks approval and only resends the final receipt on replay', async () => {
  const { root, approve, receipts, handlers } = await queued();
  await expect(processProjectIntent(root, 'unapproved')).rejects.toThrow(/approval/);
  const planId = await approve();
  expect(await readdir(root)).not.toContain('srijika.modules.json');
  expect(receipts.map((r) => r['state'])).toEqual(['planning', 'planned']);
  expect(receipts.at(-1)).toMatchObject({ planId, permissions: [], migration: true });
  expect(JSON.stringify(receipts)).not.toMatch(/src\/|CREATE TABLE|settings\.ts/);
  await expect(processProjectIntent(root, 'wrong')).rejects.toThrow(/approval/);
  const ack = handlers['receipt']!;
  handlers['receipt'] = (body) => (body['state'] === 'applied' ? { ok: false } : ack(body));
  await expect(processProjectIntent(root, planId)).rejects.toThrow(/declined/);
  const lock = join(root, 'srijika.modules.json');
  const applied = await readFile(lock, 'utf8');
  expect(applied).toContain('settings');
  handlers['receipt'] = ack;
  const retry = await processProjectIntent(root, planId);
  expect(retry).toMatchObject({ state: 'applied', replayed: true });
  expect(await readFile(lock, 'utf8')).toEqual(applied);
  expect(receipts.map((r) => r['state'])).toEqual(['planning', 'planned', 'applying', 'applied']);
});

it('rejects arbitrary commands, foreign projects, mismatched roots and expired requests', async () => {
  const { root, home, intent, handlers } = await queued();
  const other = join(home, 'second');
  await mkdir(other);
  await expect(processProjectIntent(other)).rejects.toThrow(/connection/);
  for (const change of [
    { shell: 'pwd' },
    { root },
    { projectId: 'other' },
    { connectionId: 'other' },
    { action: 'run' },
    { name: 'unknown' },
    { expiresAt: Date.now() - 1 },
  ]) {
    handlers['next'] = () => ({ intent: { ...intent, ...change } });
    await expect(processProjectIntent(root)).rejects.toThrow();
  }
  expect(await readdir(root)).not.toContain('srijika.modules.json');
});

it('reports only canonical grant IDs for reviewed module changes', async () => {
  const { root, intent, receipts } = await queued();
  intent.name = 'inventory';
  const plan = await processProjectIntent(root);
  if (!('permissions' in plan)) throw new Error('Expected a permission summary.');
  expect(plan.permissions).toEqual(['inventory.read', 'inventory.write']);
  expect(receipts.at(-1)?.['permissions']).toEqual(plan.permissions);
  expect(await readdir(root)).not.toContain('srijika.modules.json');
});

it.each(['revoked', 'cancelled', 'edited', 'disconnected', 'delayed'] as const)(
  'fails closed after a %s approval',
  async (reason) => {
    const { root, handlers, approve } = await queued();
    const planId = await approve();
    if (reason === 'revoked') handlers['status'] = () => ({ revoked: true });
    if (reason === 'cancelled') handlers['confirm'] = () => ({ ok: false });
    if (reason === 'edited')
      handlers['confirm'] = async () => {
        await appendFile(join(root, 'other.ts'), '// concurrent edit');
        return { ok: true };
      };
    if (reason === 'disconnected')
      handlers['confirm'] = async () => {
        await disconnectProject(root);
        return { ok: true };
      };
    if (reason === 'delayed') await appendFile(join(root, 'other.ts'), '// earlier edit');
    await expect(processProjectIntent(root, planId)).rejects.toThrow();
    expect(await readdir(root)).not.toContain('srijika.modules.json');
  },
);

it('allows only one local writer when two workers claim the same request', async () => {
  const { root, approve, receipts } = await queued();
  const planId = await approve();
  await Promise.allSettled([
    processProjectIntent(root, planId),
    processProjectIntent(root, planId),
  ]);
  expect(receipts.filter((r) => r['state'] === 'applying')).toHaveLength(1);
  expect(await readdir(root)).toContain('srijika.modules.json');
});
