import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { beforeAll, expect, it, vi } from 'vitest';
import { adminTemplates } from '../src/backend/admin-templates.js';

type Resources = { orders: object };
type Account = { setup: boolean };
type Entry = (
  builtin: boolean,
  authenticated: boolean,
  permissions: () => Promise<Resources | null>,
  status: () => Promise<Account | null>,
) => Promise<{ resources: Resources | null; account: Account | null }>;
let openAdmin: Entry;
beforeAll(async () => {
  const output = await mkdtemp(join(tmpdir(), 'admin-entry-'));
  const file = join(output, 'entry.mjs');
  const code = ts.transpileModule(adminTemplates['lib/admin-entry.ts']!, {
    compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext },
  });
  await writeFile(file, code.outputText);
  ({ openAdmin } = (await import(pathToFileURL(file).href)) as { openAdmin: Entry });
  return () => rm(output, { force: true, recursive: true });
});

it.each([true, false])(
  'starts both guest checks together and returns setup=%s only after authorization',
  async (setup) => {
    const access = vi.fn(() => Promise.resolve(null));
    const status = vi.fn(() => Promise.resolve({ setup }));
    const entry = openAdmin(true, false, access, status);
    expect(access).toHaveBeenCalledOnce();
    expect(status).toHaveBeenCalledOnce();
    await expect(entry).resolves.toEqual({ resources: null, account: { setup } });
    expect(status).toHaveBeenCalledOnce();
  },
);

it('rejects a disabled API and a missing status without retrying or disclosing a form', async () => {
  const status = vi.fn(() => Promise.resolve(null));
  await expect(
    openAdmin(true, false, () => Promise.reject(Error('disabled')), status),
  ).rejects.toThrow('disabled');
  await expect(openAdmin(true, false, () => Promise.resolve(null), status)).rejects.toThrow(
    'setup unavailable',
  );
  expect(status).toHaveBeenCalledTimes(2);
});

it('checks an existing session before falling back to sign-in after revocation', async () => {
  const status = vi.fn(() => Promise.resolve({ setup: false }));
  const entry = openAdmin(true, true, () => Promise.resolve(null), status);
  expect(status).not.toHaveBeenCalled();
  await expect(entry).resolves.toEqual({ resources: null, account: { setup: false } });
  expect(status).toHaveBeenCalledOnce();
});

it('does not read setup for authorized users or custom authentication', async () => {
  const status = vi.fn(() => Promise.resolve({ setup: true }));
  const resources = { orders: {} };
  await expect(openAdmin(true, true, () => Promise.resolve(resources), status)).resolves.toEqual({
    resources,
    account: null,
  });
  await expect(openAdmin(false, false, () => Promise.resolve(null), status)).resolves.toEqual({
    resources: null,
    account: null,
  });
  await expect(openAdmin(false, true, () => Promise.resolve(resources), status)).resolves.toEqual({
    resources,
    account: null,
  });
  expect(status).not.toHaveBeenCalled();
});
