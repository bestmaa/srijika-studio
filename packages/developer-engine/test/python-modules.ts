import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished } from 'vitest';
import { initializeBackend } from '../src/backend/database.js';
import { identityTables } from '../src/backend/workspace-starter.js';

const source = fileURLToPath(new URL('../../../examples/python-operations', import.meta.url));
const demo = fileURLToPath(new URL('../../../examples/python-modules', import.meta.url));

export async function project(providers = false, tables: 'none' | 'partial' | 'all' = 'none') {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'python-modules-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const copy = (start: string, name: string) =>
    cp(join(start, name), join(root, name), { recursive: true });
  await Promise.all(['src', 'srijika.bindings.json'].map((name) => copy(source, name)));
  await initializeBackend(root, 'sqlite');
  await Promise.all(['src/main.py', 'srijika.backend.json'].map((name) => copy(demo, name)));
  if (providers)
    await Promise.all(
      ['src/shared', 'srijika.module-providers.json'].map((name) => copy(demo, name)),
    );
  if (tables !== 'none') {
    const definitions = Object.entries(identityTables());
    for (const [path, content] of tables === 'partial' ? definitions.slice(0, 1) : definitions) {
      await mkdir(join(root, path, '..'), { recursive: true });
      await writeFile(join(root, path), content);
    }
  }
  return root;
}
