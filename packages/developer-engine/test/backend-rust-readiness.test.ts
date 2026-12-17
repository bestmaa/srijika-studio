import { it } from 'vitest';
import { verifyReadiness } from './readiness-contract.js';

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
const enabled = !!bin && process.env['SRIJIKA_TEST_RUST'] === '1';
const docker = process.env['SRIJIKA_TEST_DOCKER'] === '1';

it.runIf(enabled)(
  'refuses an unapproved Rust release, detects drift and emits redacted correlation events',
  () => verifyReadiness('rust', bin!),
  540_000,
);

it.runIf(enabled && docker)(
  'runs the API-only Rust candidate as an unprivileged container without Node',
  () => verifyReadiness('rust', bin!, true),
  720_000,
);
