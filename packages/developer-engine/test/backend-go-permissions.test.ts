import { it } from 'vitest';
import * as go from './go-operations.js';
import { verifyPermissions } from './permission-contract.js';
import { withIdentity } from './rust-identity.js';

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];

it.runIf(process.env['SRIJIKA_TEST_GO'] === '1' && !!bin)(
  'enforces live role edits across Go HTTP and direct calls, TypeScript and Rust',
  () => withIdentity(bin!, verifyPermissions, { go, operations: true }),
  720_000,
);
