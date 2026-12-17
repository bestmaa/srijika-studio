import { copyFile, cp, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import { verifyOperations } from './operation-contract.js';
import { prepare, release } from './rust-operations.js';

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
const repo = fileURLToPath(new URL('../../../', import.meta.url));

it.each(['examples/rust-postgres', 'crates/backend-operations'])(
  'keeps %s modules within 28 nonblank lines',
  async (name) => {
    const dir = join(repo, name, 'src');
    const files = (await readdir(dir, { recursive: true })).filter((file) => file.endsWith('.rs'));
    expect(files.length).toBeGreaterThan(0);
    const counts = await Promise.all(
      files.map(async (file) => {
        const source = await readFile(join(dir, file), 'utf8');
        return { file, lines: source.split('\n').filter((line) => line.trim()).length };
      }),
    );
    expect(counts.filter(({ lines }) => lines > 28)).toEqual([]);
  },
);

it('checks Rust module ownership in the operations crate', async () => {
  // The storage crate sits outside this package. Analyze the exact source tree in isolation.
  const root = await realpath(await mkdtemp(join(tmpdir(), 'operations-src-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const dir = join(repo, 'crates/backend-operations');
  await cp(join(dir, 'src'), join(root, 'src'), { recursive: true });
  const settings = 'srijika.rust.json';
  await copyFile(join(dir, settings), join(root, settings));
  const result = await inspectBackendArchitecture(root, 'rust');
  expect(result.diagnostics.map((d) => [d.file, d.line, d.message])).toEqual([]);
  expect(result.files.map(({ path }) => path)).toContain('src/transaction.rs');
});

it.runIf(process.env['SRIJIKA_TEST_RUST'] === '1' && !!bin)(
  'checks the release Orders binary over HTTP and direct calls, then reads durable rows after restart',
  () => verifyOperations('rust', bin!, prepare, release),
  540_000,
);
