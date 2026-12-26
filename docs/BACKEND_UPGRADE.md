# Upgrade an existing TypeScript API

Use this rehearsal to check a CLI change separately from a schema or runtime change. The check runs separately from two published versions, `@srijika/cli@0.11.0` and `@srijika/cli@0.12.0`. Use [CLI 0.22.0 from npm](BACKEND_PATHS.md#install-from-npm) or [pack the matching checkout](BACKEND_PATHS.md#install-the-candidate). Check `node "$cli" --version` before switching. Keep each package digest and use absolute executable paths throughout.

## Run a disposable upgrade

Keep the installation shell open with the Bash variables `cli` and `work`. From the repository root, with Node.js 22.23.4, npm, access to the public npm registry and permission to bind loopback ports, run the following.

```bash
mkdir -p "$work/upgrade"
node --experimental-strip-types packages/cli/test/guide-upgrade.mts "$cli" "$work/upgrade"
```

The [upgrade check](../packages/cli/test/guide-upgrade.mts) verifies the pinned SHA-512 digest of each published archive before installation. For each version it creates a private npm project in a fresh temporary directory, installs with an explicit prefix and lifecycle scripts disabled, then checks the installed package name and version. The example uses TypeScript 6.0.3 and `@types/node` 22.19.21. The API processes receive no database URL or inherited application credentials.

1. The **released CLI** creates a TypeScript workspace with SQLite and the admin app. The rehearsal adds a required seat number and an optional priority to Orders. A handwritten editor policy limits writes to the note and seat. The released CLI applies the first migration and exports a client.
2. On loopback, the test completes first-owner setup using the local proof, signs in, creates an order and reads it with the released client. It stops the server before switching packages.
3. The **candidate** uses the same workspace, TypeScript server, installed modules, SQLite file and numbered migration. It runs a strict project type check, compares the compiled model, inspects history and checks the migration preview. It compares the API export against the saved contract and applies a reviewed TypeScript generation plan in the scratch project.
4. The existing owner session reads the original order by UUID through the released client. A fresh sign-in reads it through the candidate client. Anonymous requests still receive HTTP 403 and the editor policy still rejects a priority write with HTTP 400. Setup remains closed.
5. The test switches back to the published executable and dependencies. It checks the types, compiled model and migration status again. Both clients read the same order using their respective owner sessions, including the session created after the upgrade. The custom policy still blocks a priority write.

A successful run prints both lines. Node.js may also print its SQLite warning.

```text
Verified 0.11.0 upgrade, owner sessions, SQLite history, source and both clients.
Verified 0.12.0 upgrade, owner sessions, SQLite history, source and both clients.
```

The check compares project files outside dependency and temporary output directories, including the handwritten code, database selection, module manifest and migration files. It compares the applied SQLite migration ID and checksum. The exported `contract.json` and database row types match byte for byte. The new client, row types and generated Orders source pass strict TypeScript checks. A second generation preview reports only unchanged files.

Relative to 0.11.0, the candidate adds response and pagination details to OpenAPI and validates response status in the generated client. The contract export directory can therefore have a new revision. Review the generated differences and test the client you actually ship. The check removes its disposable project on exit.

## Rehearse with your staging copy

Stop writers before making a backup. Keep source, the dependency lockfile, the existing client, numbered migrations and a consistent database backup together. For SQLite, stop the API and preserve the complete local database directory. Use a separate private staging copy. Keep account details, setup proofs, backups and session cookies out of logs and source control.

For this local SQLite rehearsal, start with a copy of the existing installation under `$work/staging`. In the same Bash session, set `api` to your staging API directory and `old` to its currently installed CLI entry. The example assumes the published 0.11.0 package is still present in the copied installation. Use your actual paths.

```bash
unset DATABASE_URL MIGRATION_DATABASE_URL SRIJIKA_ORIGIN SRIJIKA_ADMIN_DIST
api="$work/staging/apps/api"
old="$api/node_modules/@srijika/cli/dist/cli.mjs"
node "$old" backend check "$api" --json
node "$old" backend migrate inspect "$api"
node "$old" backend export "$api" --json > "$work/baseline.json"
previous="$(node -p "require(process.argv[1]).directory" "$work/baseline.json")"
```

Keep a separate copy of the old export. The `previous` variable holds its path relative to the API root. The CLI resolves `--previous` from that directory root.

```bash
node "$cli" backend check "$api" --json
node "$cli" backend migrate inspect "$api"
node "$cli" backend migrate plan "$api" --dry-run
node "$cli" backend export "$api" --previous "$previous/contract.json" --target typescript --json
node "$cli" backend generate "$api" --target typescript --json
```

For a CLI-only change, expect unchanged applied IDs, an empty pending list, a null migration plan ID, empty SQL and no breaking changes. Stop on a mismatch or a generation conflict. Review any generated files and their owners before applying a plan. If you choose to generate TypeScript source, set `plan` to the exact reviewed generation `planId`.

```bash
node "$cli" backend generate "$api" --target typescript --apply "$plan" --json
node "$cli" backend generate "$api" --target typescript --json
HOST=127.0.0.1 SRIJIKA_LOCAL_HTTP=1 node "$cli" backend serve "$api" --port 3000
```

Use the local HTTP flag only for the loopback rehearsal. Check an owner sign-in, a limited role, a denied write and a known record from your old and new clients. If setup unexpectedly opens, stop and verify the database and access configuration before creating any account. Review changes to project dependencies and run your normal build and tests before adopting the package. Running the absolute CLI alone leaves the application's pinned version in place.

## Roll back and check scope

If a check fails, stop the candidate, restore the previous package and client selection and run the old checks and reads again. For a CLI-only switch with unchanged data and schema there is no down migration. If the rehearsal changed the database, restore the matching staging backup before restarting and reconcile any later writes separately.

This exercise covers one SQLite workspace with built-in authentication and an edited TypeScript policy. It does not upgrade installed module templates or certify custom adapters, every earlier version, PostgreSQL data transfer or a native cutover. Use the [database guide](BACKEND_DATABASE_SETUP.md) for driver changes and the [PostgreSQL history checks](BACKEND_POSTGRES.md) before a runtime switch.
