import { afterEach, expect, it, vi } from 'vitest';
import { openAdmin } from '../src/static-admin/api.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('starts the manifest and fresh session together, then waits for the configured mount', async () => {
  const user = { id: 'owner', username: 'owner', owner: true, active: true };
  const send = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ mount: '/ops', brand: 'Store' }))
    .mockResolvedValueOnce(Response.json({ data: user }));
  vi.stubGlobal('fetch', send);
  const entry = openAdmin('/ops');
  const options: unknown = expect.objectContaining({
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
  });
  expect(send.mock.calls).toEqual([
    ['/ops/admin.json', options],
    ['/api/_modules/auth/me', options],
  ]);
  await expect(entry).resolves.toEqual({ brand: 'Store', user });
  expect(send).toHaveBeenCalledTimes(2);
});

it.each([401, 403])('keeps a %i session signed out', async (status) => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ mount: '/ops', brand: 'Store' }))
    .mockResolvedValueOnce(new Response(null, { status }));
  vi.stubGlobal('fetch', send);
  await expect(openAdmin('/ops')).resolves.toEqual({ brand: 'Store', user: null });
  expect(send).toHaveBeenCalledTimes(2);
});

it('blocks the workspace for an invalid mount or a failed identity read', async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ mount: '/other', brand: 'Store' }))
    .mockResolvedValueOnce(Response.json({ data: { id: 'member' } }))
    .mockResolvedValueOnce(Response.json({ mount: '/ops', brand: 'Store' }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', send);
  await expect(openAdmin('/ops')).rejects.toThrow('Check admin configuration');
  await expect(openAdmin('/ops')).rejects.toMatchObject({ status: 503 });
});
