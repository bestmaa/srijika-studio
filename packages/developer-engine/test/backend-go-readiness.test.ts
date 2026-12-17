import { it } from 'vitest';
import { verifyReadiness } from './readiness-contract.js';

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
const enabled = !!bin && process.env['SRIJIKA_TEST_GO'] === '1';
const docker = process.env['SRIJIKA_TEST_DOCKER'] === '1';

it.runIf(enabled)(
  'refuses an unapproved Go release, detects drift and emits redacted correlation events',
  () => verifyReadiness('go', bin!),
  540_000,
);

it.runIf(enabled && docker)(
  'runs the API-only Go candidate as an unprivileged container without Node',
  () => verifyReadiness('go', bin!, true),
  720_000,
);
