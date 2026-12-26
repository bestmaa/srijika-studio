import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, vi } from 'vitest';
import { initializeBackend } from '../src/backend/database.js';

export async function deviceFixture(scope: 'inventory' | 'actions' = 'inventory') {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'sj-pair-')));
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  onTestFinished(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await rm(home, { recursive: true, force: true });
  });
  const root = join(home, 'checkout');
  await mkdir(root);
  await initializeBackend(root, 'sqlite');
  const origin = 'https://example.org';
  const selected = { organizationId: 'org', projectId: 'project', scope };
  const request = { ...selected, origin };
  const grant = { ...selected, connectionId: 'first', expiresAt: Date.now() + 60000 };
  const challenge = {
    userCode: 'ABC-123',
    deviceCode: randomBytes(32).toString('hex'),
    expiresAt: Date.now() + 30000,
  };
  const token = randomBytes(32).toString('hex');
  const calls: { op: string; body: Record<string, unknown> }[] = [];
  const handlers: Record<string, (body: Record<string, unknown>) => unknown> = {
    start: () => challenge,
    exchange: () => ({ ...grant, token }),
    status: () => grant,
    disconnect: () => ({ ok: true }),
    sync: () => ({ ok: true }),
  };
  vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
    const op = url.split('/').at(-1)!;
    expect(url).toEqual(origin + '/api/connector/v1/' + op);
    if (typeof options.body !== 'string') throw new Error('Expected JSON body.');
    const body = JSON.parse(options.body) as Record<string, unknown>;
    calls.push({ op, body });
    if (!['start', 'exchange'].includes(op)) {
      expect(new Headers(options.headers).get('Authorization')).toBe('Bearer ' + token);
      expect(body['connectionId']).toBe('first');
    }
    return Response.json(await handlers[op]!(body));
  });
  return { home, root, grant, request, challenge, calls, handlers, token };
}
