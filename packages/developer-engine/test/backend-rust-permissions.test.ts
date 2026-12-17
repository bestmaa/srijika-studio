import { it } from 'vitest';
import { verifyPermissions } from './permission-contract.js';
import { withIdentity } from './rust-identity.js';

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];

it.runIf(process.env['SRIJIKA_TEST_RUST'] === '1' && !!bin)(
  'enforces current method, route, role and field permissions over HTTP and direct Rust calls',
  () => withIdentity(bin!, verifyPermissions, { operations: true }),
  540_000,
);
