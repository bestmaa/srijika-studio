import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loadRuntimeBindings } from '../src/backend/http.js';

async function directory() {
  return realpath(await mkdtemp(join(tmpdir(), 'bindings test-')));
}

const legacy = "export default {authenticate: () => 'legacy', policies: {}};";
const typed =
  "const role: string = 'typed'; export default {authenticate: () => role, policies: {}};";

it.each([
  [true, false, 'typed'],
  [true, true, 'typed'],
  [false, true, 'legacy'],
] as const)('loads runtime bindings with ts=%s and mjs=%s', async (ts, mjs, role) => {
  const root = await directory();
  try {
    if (ts) await writeFile(join(root, 'srijika.server.ts'), typed);
    if (mjs) await writeFile(join(root, 'srijika.server.mjs'), legacy);
    const bindings = await loadRuntimeBindings(root);
    expect(bindings.authenticate(new Request('http://localhost'))).toBe(role);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('reports missing entries and never masks a failed TypeScript import', async () => {
  const root = await directory();
  try {
    await expect(loadRuntimeBindings(root)).rejects.toThrow(
      'srijika.server.ts or srijika.server.mjs',
    );
    await writeFile(join(root, 'srijika.server.mjs'), legacy);
    await writeFile(join(root, 'srijika.server.ts'), "throw new Error('missing configuration');");
    await expect(loadRuntimeBindings(root)).rejects.toThrow('missing configuration');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('rejects incomplete bindings before opening the database', async () => {
  const root = await directory();
  try {
    await writeFile(join(root, 'srijika.server.ts'), 'export default { policies: {} };');
    await writeFile(join(root, 'srijika.server.mjs'), legacy);
    await expect(loadRuntimeBindings(root)).rejects.toThrow('authenticate and policies');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
