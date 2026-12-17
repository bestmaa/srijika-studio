import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import { buildVerifier } from './rust-postgres.js';
import { verifyStorage } from './storage-postgres.js';

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
const source = fileURLToPath(
  new URL('../../../crates/backend-storage/examples/verify/', import.meta.url),
);

it('checks ownership and line counts with the PostgreSQL driver enabled', async () => {
  const root = fileURLToPath(new URL('../../../crates/backend-storage/', import.meta.url));
  const result = await inspectBackendArchitecture(root, 'rust');
  expect(result.diagnostics).toEqual([]);
  const files = result.files.map((file) => file.path);
  expect(files).toContain('src/postgres/transaction.rs');
  expect(files).toContain('src/codec/cell.rs');
  expect(result.files.every((file) => file.meaningfulLines <= 28)).toBe(true);
});

it('keeps the Rust storage example within 28 nonblank lines per module', async () => {
  const files = (await readdir(source)).filter((name) => name.endsWith('.rs'));
  expect(files).toContain('main.rs');
  await Promise.all(
    files.map(async (name) => {
      const text = await readFile(join(source, name), 'utf8');
      expect(text.split('\n').filter((line) => line.trim()).length, name).toBeLessThanOrEqual(28);
    }),
  );
});

it.runIf(process.env['SRIJIKA_TEST_RUST'] === '1' && !!bin)(
  'checks pooled Rust writes, locks and cancelled transactions against a TypeScript reader',
  () => verifyStorage('Rust', bin!, buildVerifier),
  240000,
);
