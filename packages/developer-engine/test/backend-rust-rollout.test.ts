import { it } from 'vitest';
import { verifyRollout } from './rollout-contract.js';

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];

it.runIf(process.env['SRIJIKA_TEST_RUST'] === '1' && !!bin)(
  'restores a populated Hono backup, drains a live Rust cancellation and rolls back without replaying effects',
  () => verifyRollout(bin!),
  540_000,
);
