import { copyFile, cp, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import { verifyIdentity } from './identity-contract.js';
import { withIdentity } from './rust-identity.js';

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
const source = fileURLToPath(new URL('../../../crates/backend-identity/', import.meta.url));

it('checks Unix identity module ownership and 28-line source budgets', async () => {
  // Analyze the original sources independently of the sibling Cargo path dependencies.
  const root = await realpath(await mkdtemp(join(tmpdir(), 'identity-src-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await cp(join(source, 'src'), join(root, 'src'), { recursive: true });
  const config = 'srijika.rust.json';
  await copyFile(join(source, config), join(root, config));
  const result = await inspectBackendArchitecture(root, 'rust');
  expect(result.diagnostics.map((d) => [d.file, d.line, d.message])).toEqual([]);
  expect(result.files.map(({ path }) => path)).toContain('src/session.rs');
  for (const file of await readdir(join(root, 'src'), { recursive: true })) {
    if (!file.endsWith('.rs')) continue;
    const text = await readFile(join(root, 'src', file), 'utf8');
    expect(text.split('\n').filter((line) => line.trim()).length, file).toBeLessThanOrEqual(28);
  }
});

it.runIf(process.env['SRIJIKA_TEST_RUST'] === '1' && !!bin)(
  'shares one owner, revocable sessions, recovery and audit across managed Rust and TypeScript',
  () => withIdentity(bin!, verifyIdentity),
  540_000,
);
