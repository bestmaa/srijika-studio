#!/usr/bin/env bash
# Run the packaged generator and the two Linux image rehearsals on a local Docker host.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${SRIJIKA_RELEASE_CLI:?Set the absolute path to the installed candidate CLI}"
[[ "$SRIJIKA_RELEASE_CLI" = /* && -f "$SRIJIKA_RELEASE_CLI" ]]
[[ "$(uname -s)" = Linux && "$(docker info --format '{{.OSType}}')" = linux ]]
scratch="$(mktemp -d)"
trap 'rm -rf -- "$scratch"' EXIT
export SRIJIKA_TEST_POSTGRES_BIN="${SRIJIKA_TEST_POSTGRES_BIN:-$(pg_config --bindir)}"
export SRIJIKA_TEST_RUST=1 SRIJIKA_TEST_GO=1 SRIJIKA_TEST_DOCKER=1
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$scratch/target}"
report="$scratch/images.json"
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts \
  --maxWorkers=1 --no-cache --reporter=default --reporter=json --outputFile.json="$report" \
  test/backend-rust-readiness.test.ts test/backend-go-readiness.test.ts
node --input-type=module - "$report" <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
for (const language of ['rust', 'go']) {
  const suite = report.testResults.find((test) => test.name.endsWith('/backend-' + language + '-readiness.test.ts'));
  assert.ok(suite, language + ' readiness suite missing');
  const tests = suite.assertionResults;
  assert.ok(tests.some((test) => test.title.includes('container')), language + ' container case missing');
  assert.ok(tests.length >= 2 && tests.every((test) => test.status === 'passed'), language + ' check failed or skipped');
}
console.log('Verified native and container readiness for Rust and Go.');
JS
