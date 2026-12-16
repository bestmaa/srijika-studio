import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import {
  backendIRSchema,
  inspectBackend,
  inspectBackendIR,
  serializeBackendIR,
} from '@srijika/developer-engine';
import { runSrijikaCli } from '../src/cli.js';

const declaration = 'src/features/orders/orders.resource.ts';
const source = `export default {
  id: 'orders',
  fields: { id: { type: 'uuid', primary: true }, note: { type: 'text' } },
  operations: { list: { policy: 'reader' } }
} as const;
`;

const run = (...args: string[]) => runSrijikaCli(['backend', 'ir', ...args]);

afterEach(() => {
  vi.restoreAllMocks();
});

async function project() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'backend-ir-')));
  await mkdir(join(root, 'src/features/orders'), { recursive: true });
  await writeFile(join(root, declaration), source);
  await writeFile(join(root, 'srijika.server.ts'), "throw new Error('Runtime was loaded');");
  return root;
}

it('prints the portable schema without inspecting an API', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  expect(await run('--schema')).toBe(0);
  expect(log).toHaveBeenCalledExactlyOnceWith(JSON.stringify(backendIRSchema, null, 2));
});

it('keeps the canonical model, locations and legacy check output separate without writing files', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const root = await project();
  try {
    const files = (await readdir(root, { recursive: true })).sort();
    const { ir, locations } = await inspectBackendIR(root);
    if (!ir) throw new Error('Expected a valid Orders model');
    const expected = serializeBackendIR(ir);
    expect(await run(root)).toBe(0);
    expect(log).toHaveBeenCalledExactlyOnceWith(expected);
    expect(JSON.parse(expected)).toMatchObject({
      kind: 'srijika.backend',
      version: 1,
      resources: [{ id: 'orders', operations: { list: { path: '/api/orders' } } }],
    });
    expect(expected).not.toContain(declaration);

    log.mockClear();
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
    try {
      expect(await run()).toBe(0);
      expect(log).toHaveBeenCalledExactlyOnceWith(expected);
    } finally {
      cwd.mockRestore();
    }

    expect(Object.values(locations).some((entry) => entry.file === declaration)).toBe(true);
    for (const args of [
      [root, '--locations'],
      ['--locations', root],
    ]) {
      log.mockClear();
      expect(await run(...args)).toBe(0);
      expect(log).toHaveBeenCalledExactlyOnceWith(JSON.stringify(locations, null, 2));
    }
    log.mockClear();
    expect(await runSrijikaCli(['backend', 'check', root, '--json'])).toBe(0);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify(await inspectBackend(root), null, 2),
    );
    expect((await readdir(root, { recursive: true })).sort()).toEqual(files);
    expect(await readFile(join(root, declaration), 'utf8')).toBe(source);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('reports source diagnostics only on stderr for invalid declarations', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const root = await project();
  try {
    await writeFile(join(root, declaration), source.replace("'orders'", "'wrong'"));
    expect(await run(root)).toBe(1);
    expect(await run(root, '--locations')).toBe(1);
    expect(log).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining(declaration + ':2:7 backend/declaration'),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('rejects incompatible modes, option values, unknown flags and extra paths', async () => {
  await expect(run('--schema', '--locations')).rejects.toThrow(/--schema/);
  await expect(run('app', '--schema')).rejects.toThrow(/--schema/);
  await expect(run('--locations=yes')).rejects.toThrow(/does not accept/);
  await expect(run('--schema=yes')).rejects.toThrow(/does not accept/);
  await expect(run('--unknown')).rejects.toThrow(/Unknown option/);
  await expect(run('first', 'second')).rejects.toThrow(/one API directory/);
});
