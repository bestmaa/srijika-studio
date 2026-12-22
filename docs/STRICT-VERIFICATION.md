# Strict workspace verification results

The [strict check](STRICT-WORKSPACES.md) was exercised against a local CLI
tarball and a disposable Orders project. The test used Node.js 24.19.0,
npm 12.0.2, pnpm 11.18.0 and Ubuntu 26.04 x86-64 under WSL2 on a Ryzen 7
8700G. The candidate identified itself as 0.13.0 during development.
Use a source checkout containing the strict changes to reproduce these results.
The published package with that version may predate these commands.

## What passed

| Selection                                                                | Observed result                                                                                                                               |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript, hybrid, SQLite, admin and seller                             | All six layers passed before and after both production builds. Migration 000001 applied to a fresh local database with no pending migrations. |
| TypeScript, custom HTTP host, standalone seller                          | Five layers passed. The built seller page rendered an order created through the custom host.                                                  |
| TypeScript, direct dispatch, no frontend                                 | Four layers passed. No Next.js app was required.                                                                                              |
| Go, Rust and Python, each in architecture-only mode                      | Boundaries, ownership and the selected language passed. The contract layer explicitly reported skipped.                                       |
| Go, Rust and Python, each in hybrid mode with SQLite and direct dispatch | All four layers passed for each target, including resource contracts and the corresponding build or type checker.                             |

The hybrid TypeScript service generated 35 API source files, 27 admin files
and three seller files. These 65 files were all TypeScript or TSX. Counts
exclude dependencies, framework-generated files, styles, database files and
the compiled client package. TypeScript 6.0.3 checked the apps. Next.js
16.4.5 and React 19.2.8 produced the two production builds. Both seller
servers returned HTTP 200 using server credentials. Both APIs rejected
anonymous Orders requests with HTTP 403.

The browser workflow exercised owner setup, sign-in, team changes and
role-restricted navigation. The separate PostgreSQL 18.6 reference run
also covered the existing JavaScript dashboard flow. The native checks
used Go 1.27.1, Rust and Cargo 1.97.1, and Pyright 1.1.414. They checked
architecture, compilation or types. They did not start native HTTP servers
or migrate native databases.

## Repeat the packaged check

Start in a trusted repository checkout with its development dependencies
installed. Use Bash and a fresh temporary directory. The override installs
the same local package into each generated API. It leaves the application's
declared dependencies unchanged.

```sh
set -eu
repo="$PWD"
work="$(mktemp -d)"
mkdir "$work/tools"
unset DATABASE_URL MIGRATION_DATABASE_URL
export NEXT_TELEMETRY_DISABLED=1

pnpm cli:build
archive="$(npm pack ./packages/cli --ignore-scripts --silent --pack-destination "$work")"
printf '%s\n' '{"private":true}' > "$work/tools/package.json"
npm install --prefix "$work/tools" --ignore-scripts --omit=optional \
  --prefer-offline --no-fund --no-audit "$work/$archive"
cli="$work/tools/node_modules/@srijika/cli/dist/cli.mjs"

install_candidate() (
  cd "$1"
  printf "\noverrides:\n  '@srijika/cli': 'file:../%s'\n" "$archive" >> pnpm-workspace.yaml
  pnpm install --ignore-scripts --prefer-offline
  cmp "$cli" apps/api/node_modules/@srijika/cli/dist/cli.mjs
)

node "$cli" backend workspace create "$work/shop" --strict \
  --target typescript --mode hybrid --database sqlite --apps admin,seller
install_candidate "$work/shop"
cd "$work/shop"
node "$cli" workspace check . --strict --json > "$work/before.json"
node "$cli" backend migrate plan apps/api
node "$cli" backend migrate apply apps/api
pnpm --filter admin build
pnpm --filter seller build
node "$cli" workspace check . --strict --json > "$work/built.json"
cmp "$work/before.json" "$work/built.json"
cd "$repo"
```

With the repository's Chromium dependency installed, the existing browser
test uses the checkout CLI build to serve the API and starts the generated
admin on loopback. Run it once per fresh database.

```sh
node tests/e2e/generated-admin-smoke.mjs "$work/shop" /admin --managed
```

## Prove failures stay visible

The following additions are confined to the temporary workspace. The
check returned exit code 1 and reported the 29th meaningful line, the
untyped admin source and the incompatible seller field in the same JSON
result. The API TypeScript layer still passed. A second run included a
seller re-export through a private API alias. That check also identified
the cross-app dependency. After restoring the sources, the clean result
matched the original byte for byte.

```sh
cd "$work/shop"
cp apps/seller/tsconfig.json "$work/config.json"
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from 'node:fs'
const config = JSON.parse(readFileSync('apps/seller/tsconfig.json', 'utf8'))
config.compilerOptions.paths = { '@private/*': ['../api/*'] }
writeFileSync('apps/seller/tsconfig.json', JSON.stringify(config, null, 2))
const fixtures = {
  'apps/api/src/features/orders/oversized.ts': Array.from(
    { length: 29 }, (_, i) => 'export const item' + i + ' = ' + i + ';'
  ).join('\n'),
  'apps/admin/app/unchecked.js': 'export const price = 5;',
  'apps/seller/app/alias.ts': "export { item1 } from '@private/src/features/orders/oversized';",
  'apps/seller/app/broken.ts':
    "import type { Resources } from '@workspace/api-client';\n" +
    "export const order: Resources['orders']['row'] = { id: '1', note: true };",
}
for (const [name, text] of Object.entries(fixtures)) {
  writeFileSync(name, text, { flag: 'wx' })
}
JS
status=0
node "$cli" workspace check . --strict --json > "$work/broken.json" || status=$?
test "$status" = 1
for text in 'backend/line-limit' 'Untyped source' 'TS2322' 'belongs to another app'; do
  grep -F "$text" "$work/broken.json"
done
rm -- apps/api/src/features/orders/oversized.ts apps/admin/app/unchecked.js apps/seller/app/broken.ts apps/seller/app/alias.ts
cp "$work/config.json" apps/seller/tsconfig.json
node "$cli" workspace check . --strict --json > "$work/clean.json"
cmp "$work/before.json" "$work/clean.json"
cd "$repo"
```

## Repeat independent and alternate target checks

Use a C compiler for bundled SQLite support, install the project toolchains
on PATH and allow the build tools to resolve their dependencies.

```sh
node "$cli" backend workspace create "$work/seller" --strict \
  --target typescript --database sqlite --adapter custom --apps seller
install_candidate "$work/seller"
node "$cli" workspace check "$work/seller" --strict --json
(cd "$work/seller" && pnpm --filter seller build)

node "$cli" backend workspace create "$work/direct" --strict \
  --target typescript --database sqlite --adapter none
install_candidate "$work/direct"
node "$cli" workspace check "$work/direct" --strict --json

checker="$repo/packages/developer-engine/node_modules/pyright/index.js"
for target in go rust python; do
  args=()
  if test "$target" = python; then args+=(--checker "$checker"); fi
  node "$cli" backend workspace create "$work/$target" --strict \
    --target "$target" --mode architecture-only
  node "$cli" workspace check "$work/$target" --strict --json "${args[@]}"
  node "$cli" backend workspace create "$work/$target-api" --strict \
    --target "$target" --mode hybrid --database sqlite --adapter none
  node "$cli" workspace check "$work/$target-api" --strict --json "${args[@]}"
done
```

For the PostgreSQL workflow, use the test's isolated server as a regular
user with PostgreSQL development binaries and a C compiler installed.

```sh
SRIJIKA_RUN_BACKEND_REFERENCE=1 SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)" \
  pnpm --filter @srijika/developer-engine exec vitest run \
  --config vitest.config.ts test/backend-reference.test.ts
```

## Trace the correct admin source

The graph for the strict workspace pointed both `screen/admin/orders`
and its list-operation edge to `apps/admin/app/[[...segments]]/page.tsx`.
The same two locations pointed to `page.jsx` for the JavaScript starter.

```sh
node "$cli" backend workspace create "$work/legacy" --target typescript --database sqlite --apps admin
node "$cli" context --graph --project "$work/shop" --json > "$work/admin-graph.json"
node "$cli" context --graph --project "$work/legacy" --json > "$work/legacy-graph.json"
```

## Check the resource generator across database selections

For each hybrid direct-dispatch API, both [workflow previews](RESOURCE-WORKFLOW.md)
listed the same public operations and migration SQL. The default plan included
five artifacts, the headless plan four. The plan IDs differed. Snapshots of
relative file names and content digests stayed identical across previews.
Only the workflow output directory changed on apply. Each application used
a new workspace without database credentials.

| Target     | Databases                  | Applied plans | Passing generated contract tests |
| ---------- | -------------------------- | ------------: | -------------------------------: |
| TypeScript | SQLite, PostgreSQL, PGlite |             3 |                                3 |
| Go         | SQLite, PostgreSQL         |             2 |                                4 |
| Rust       | SQLite, PostgreSQL         |             2 |                                4 |
| Python     | SQLite, PostgreSQL         |             2 |                                2 |

All nine applied plans verified. The Go and Rust examples declare both
Items and Orders. The TypeScript and Python examples declare Orders. The
13 tests exercise public client operations and argument validation. A
successful preview or test does not indicate that migrations were applied.

```sh
for target in typescript go rust python; do
  databases=(sqlite postgres)
  if test "$target" = typescript; then databases+=(pglite); fi
  for db in "${databases[@]}"; do
    dir="$work/matrix-$target-$db"
    node "$cli" backend workspace create "$dir" --strict --target "$target" \
      --mode hybrid --adapter none --database "$db"
    api="$dir/apps/api"
    node "$cli" backend workflow "$api" --target "$target" --json > "$dir-full.json"
    node "$cli" backend workflow "$api" --target "$target" --headless --json > "$dir-headless.json"
  done
done
```

Review the plans before applying one from each pair. The run used
`--headless` for SQLite and the default output for the other databases.
For example, after reviewing the Go SQLite plan, run the following.

```sh
api="$work/matrix-go-sqlite/apps/api"
plan="$(node -p 'require(process.argv[1]).planId' "$work/matrix-go-sqlite-headless.json")"
node "$cli" backend workflow "$api" --target go --headless --apply "$plan"
node "$cli" backend workflow "$api" --target go --headless --verify
node --experimental-strip-types --test "$api/.srijika/generated/backend/workflow/contract.test.ts"
```

Keep the generated workspace for inspection or remove the temporary
directory once testing finishes. Keep the full release suite in CI.
