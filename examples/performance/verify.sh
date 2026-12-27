#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
cli="$root/packages/cli/dist/cli.mjs"
example="$root/examples/performance"
tmp=$(mktemp -d)
trap 'rm -f -- "$tmp"/{sample,go,python,rust,typescript,report,baseline,candidate}.json "$tmp/measure"; rmdir -- "$tmp"' EXIT
pnpm exec tsc -p "$example/tsconfig.json"
rustc --edition 2021 "$example/measure.rs" -o "$tmp/measure"
"$tmp/measure" > "$tmp/rust.json"
go run "$example/measure.go" > "$tmp/go.json"
python3 -I -B "$example/measure.py" > "$tmp/python.json"
node --experimental-strip-types "$example/measure.ts" > "$tmp/typescript.json"
cp "$example/budget.json" "$tmp/sample.json"
for target in typescript go rust python; do
  node "$cli" performance check "$target.json" --project "$tmp" --budget sample.json --strict --json > "$tmp/report.json"
  node -e '
    const report = require(process.argv[1]);
    const warm = report.groups.find(row => row.phase === "warm");
    if (report.target !== process.argv[2] || !report.passed || warm?.count !== 20 || !Number.isFinite(warm.p95Ms)) process.exit(1);
    console.log(report.target, warm.count, "warm samples and a valid p95");
  ' "$tmp/report.json" "$target"
done
node -e '
  const fs = require("node:fs");
  const source = require(process.argv[1] + "/go.json");
  for (const [name, ms] of [["baseline", 10], ["candidate", 12]]) {
    for (const sample of source.samples) sample.durationMs = ms;
    fs.writeFileSync(process.argv[1] + "/" + name + ".json", JSON.stringify(source));
  }
' "$tmp"
status=0
node "$cli" performance benchmark candidate.json --baseline baseline.json --project "$tmp" --strict --json > "$tmp/report.json" || status=$?
test "$status" = 1
node -e '
  const report = require(process.argv[1]);
  if (report.passed || report.findings.length !== 2 || !report.findings.every(f => f.code === "regression")) process.exit(1);
  console.log("Strict regression detection passed");
' "$tmp/report.json"
