import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { inspectBackendArchitecture } from '../src/backend/architecture-only.js';
import * as go from './go-operations.js';
import { verifyIdentity } from './identity-contract.js';
import { withIdentity } from './rust-identity.js';

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
const source = fileURLToPath(new URL('../../go-identity/', import.meta.url));

it('checks ownership and 28-line source budgets for Go identity', async () => {
  const report = await inspectBackendArchitecture(source, 'go');
  expect(report.diagnostics).toEqual([]);
  expect(report.files.length).toBeGreaterThan(0);
  expect(report.files.every((file) => file.meaningfulLines <= 28)).toBe(true);
});

it.runIf(process.env['SRIJIKA_TEST_GO'] === '1' && !!bin)(
  'shares one owner, sessions and recovery across Go, Rust and TypeScript in one PostgreSQL database',
  () => withIdentity(bin!, verifyIdentity, { go, operations: true }),
  720_000,
);
