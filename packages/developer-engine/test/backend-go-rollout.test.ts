import { it } from 'vitest';
import * as go from './go-operations.js';
import { verifyRollout } from './rollout-contract.js';

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];

it.runIf(process.env['SRIJIKA_TEST_GO'] === '1' && !!bin)(
  'switches one client between Hono, Rust and Go and restores service after rejected and drained releases',
  () => verifyRollout(bin!, go),
  720_000,
);
