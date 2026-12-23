# Choose a backend during setup

Start with TypeScript and Hono, select a native server or keep your existing libraries. The selection flags require [CLI 0.13.0](BACKEND_PATHS.md#install-the-candidate). The commands below use a [source checkout](DEVELOPMENT.md). With the installed package, run `node "$cli" backend workspace options` in the installation shell to see the same choices.

## See available choices

From the repository root with dependencies installed, run the Bash commands in one shell. Use Node.js 22.23.4 or newer and pnpm 11.18.0.

```sh
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
node "$cli" backend workspace options
```

For a machine-readable list, add `--json` to `workspace options`. For guided setup, run `node "$cli" backend workspace create "$work/guided" --interactive`. Enter the language and mode first. The remaining questions depend on those choices. For scripts, select options explicitly or [replay a configuration](#repeat-a-configuration). Use a new destination each time. Invalid combinations fail before creating a project. An existing destination stays intact. For example, `--target go --database pglite` fails. Choose `sqlite` to work locally with Go or Rust.

With no selection flags, `backend workspace create shop` keeps the TypeScript, Hono and managed defaults. It prompts for the database in a terminal and defaults to local PGlite. For the [original workflow](BACKEND_WORKSPACE.md) with a database selected in advance, run the following command.

```sh
node "$cli" backend workspace create "$work/shop" --database pglite --apps admin,storefront
```

For a source build with `--strict`, see [strict workspace checks](STRICT-WORKSPACES.md) and [typed admin and dashboard setup](STRICT-DASHBOARDS.md). Generated JavaScript dashboards remain available when the flag is omitted.

## Choose a mode

| `--mode`            | What you get                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `architecture-only` | A feature in `apps/api` and ownership checks. You supply the runtime, database and libraries. No resource client or dashboards. |
| `managed`           | An Orders resource, generated operations, policies, a database configuration and `packages/api-client`.                         |
| `hybrid`            | Managed operations and an editable action. TypeScript, Go and Rust also add `GET /api/tickets/:id` for reads.                   |

## Choose an adapter

Use this table for `managed` and `hybrid`. Omitting `--adapter` selects `starter`. The `custom` option gives you editable integration code. Choose `none` to call managed operations without an HTTP listener.

| `--target`   | `--adapter starter` | `--adapter custom`                                                  | `--adapter none`                      | `--database`                     |
| ------------ | ------------------- | ------------------------------------------------------------------- | ------------------------------------- | -------------------------------- |
| `typescript` | Hono                | Node HTTP in `apps/api/src/host/server.ts`                          | `openService` in `apps/api/direct.ts` | `pglite`, `sqlite` or `postgres` |
| `rust`       | Axum and Tokio      | Router function in `apps/api/src/router.rs`, no listener            | `--direct`                            | `postgres` or `sqlite`           |
| `go`         | `net/http`          | Editable `net/http` registration in `apps/api/cmd/orders/router.go` | `--direct`                            | `postgres` or `sqlite`           |
| `python`     | ASGI via Uvicorn    | In-process host in `apps/api/src/worker.py`                         | Direct Python worker                  | `sqlite` or `postgres`           |

CLI 0.13.0 also supports [Python setup](BACKEND_PYTHON_WORKSPACE.md), including explicit `asgi`, `wsgi` and `fastapi` adapters. These HTTP choices can serve the static admin or independent dashboards. Rust and Go default to PostgreSQL. Choose [SQLite for local development](BACKEND_NATIVE_SQLITE.md) to start without a server and transfer the data later. Add `--dry-run` to `backend workspace create` to review the selected driver and proposed migration before creating a managed or hybrid workspace. Native workspaces include generated code and local support packages. The compiled API runs without Node.js. The CLI and Next.js apps still use Node.js.

- **API only**. Omit `--apps` or use `--apps none`. The default `--auth custom` gives you an editable credential provider. Use the [public contract](BACKEND_PUBLIC_API.md) to connect a separate frontend.
- **First owner**. Include `admin` in `--apps` to select `--auth builtin` by default. Use any starter or the custom TypeScript host. Native admin requires built-in accounts. TypeScript also allows `--apps admin --auth custom` for its [custom login example](BACKEND_ADMIN.md#choose-the-authentication-model).
- **Static admin**. Select the starter with built-in accounts and [serve a static admin on the API port](BACKEND_STATIC_ADMIN.md). You can keep the hosted Next.js app in the same workspace.
- **Other dashboards**. Choose unique names such as `--apps storefront,seller`. The name `api` is reserved. All starters, custom TypeScript and custom Go support these frontends. Custom Go excludes `admin`. Custom Rust, custom Python and direct-only projects have no HTTP frontend.

Use up to 127 dashboard names, each 1–64 characters. Start with a lowercase English letter and use lowercase letters, digits and single hyphens between words. The names `next`, `react`, `react-dom`, `constructor`, `con`, `prn`, `aux`, `nul`, `com0`–`com9` and `lpt0`–`lpt9` are also reserved for compatibility with dependencies, pnpm and Windows. When adding a dashboard, avoid names already used as dependencies by other frontends.

The two uses of `custom` are independent. For example, `--adapter starter --auth custom` keeps the supplied router while you change authentication.

## Start with ownership checks

Choose `architecture-only` to keep the 28-line limit and feature boundaries while writing the rest yourself. This mode sets adapter, database and authentication to `none`. Leave the app list empty.

```sh
node "$cli" backend workspace create "$work/structure" --target typescript --mode architecture-only
node "$cli" backend check "$work/structure/apps/api" --architecture-only --target typescript
```

For a different language, change the target in **both** commands and choose a fresh directory. See the [TypeScript](BACKEND_ARCHITECTURE_ONLY.md), [Rust](BACKEND_RUST_ARCHITECTURE.md) and [Go](BACKEND_GO_ARCHITECTURE.md) rules.

## Create an API and choose where to customize it

These examples need no running database during creation. Each creates a separate project.

```sh
node "$cli" backend workspace create "$work/local" --target typescript --mode hybrid \
  --adapter custom --database sqlite --auth custom --apps none
node "$cli" backend workspace create "$work/worker" --target rust --mode managed \
  --adapter none --database postgres --auth custom
node "$cli" backend workspace create "$work/desk" --target go --mode hybrid \
  --adapter custom --database postgres --auth custom
```

**TypeScript.** Edit the Node listener under `apps/api/src/host` or the `annotate` action in the Orders feature. Use the same CLI version in the API package and the workspace generator. This local example packs the build above and previews the SQLite setup.

```sh
(cd packages/cli && npm pack --offline --ignore-scripts --pack-destination "$work")
(cd "$work/local" && pnpm --filter api add -D "$work"/srijika-cli-*.tgz)
node "$cli" backend setup "$work/local/apps/api" --json
```

Review the SQLite plan. Run `node "$cli" backend setup "$work/local/apps/api" --apply PLAN_ID` with the returned `planId` in place of `PLAN_ID`. Repeat with `--verify` in place of `--apply PLAN_ID`. Supply `ORDERS_READ_TOKEN` and `ORDERS_EDIT_TOKEN` privately for the example provider. Run `pnpm --filter api dev` from the new project. With `--adapter none`, import `openService`, pass the API directory and call `dispatch`. Await `close()` when finished.

**Rust and Go.** The native templates keep the resource declarations in `apps/api/src/features`. Edit policies or actions in Rust or Go using the [binding map](BACKEND_BINDINGS.md). The hybrid example includes `cancel`. Inspect the Go example before deploying.

```sh
api="$work/desk/apps/api"
node "$cli" backend bindings "$api" --target go --json
node "$cli" backend export "$api" --target go --json
node "$cli" backend migrate plan "$api" --target go --dry-run
```

Repeat for `"$work/worker/apps/api"` with `--target rust`. Review and [apply each migration](BACKEND_POSTGRES.md#review-and-deploy-a-pending-batch) to its own test database. Supply that project's restricted `DATABASE_URL` and run `backend migrate verify` with the same target. Keep the migration login out of the server.

```sh
(cd "$work/desk" && go build -mod=readonly -o orders ./apps/api/cmd/orders)
(cd "$work/worker" && cargo build --locked --manifest-path apps/api/Cargo.toml)
```

Use Go 1.25 or newer and the [Rust toolchain](BACKEND_RUST_OPERATIONS.md). On a fresh checkout, [regenerate ignored output](BACKEND_GENERATION.md) in `apps/api` with `--generator go-postgres` or `--generator rust-postgres` before building. The example bearer providers use `SRIJIKA_READER_TOKEN` and `SRIJIKA_EDITOR_TOKEN`. Supply distinct test values only to the process that needs them.

- In `desk`, run `./orders --port 3000`. Check `GET /healthz` for 204. The route is local to the custom router. Registered operations still pass through the policy dispatcher.
- In `worker`, run `cargo run --locked --manifest-path apps/api/Cargo.toml -- --direct`. The process reads one JSON request per line. For a custom Rust adapter instead, select `--adapter custom` at creation and try `cargo run --locked --manifest-path apps/api/Cargo.toml --example custom`.
- For either native target with `--adapter starter --auth builtin --apps admin`, launch the server with `--port 3000 --managed apps/api` from the workspace root. After `pnpm install`, start `pnpm --filter admin dev --port 3001` separately and open `http://localhost:3001/admin`. See [Go identity](BACKEND_GO_IDENTITY.md) or [Rust identity](BACKEND_RUST_IDENTITY.md) for installation proof and recovery.

For the sample storefront or seller app, set `API_ORIGIN` to the API URL on the Next server. Set its `ORDERS_READ_TOKEN` to the value of `SRIJIKA_READER_TOKEN` on a native API or `ORDERS_READ_TOKEN` on a TypeScript API. Keep service credentials out of browser code.

## Repeat a configuration

Each creation saves the selected options at the new workspace root. For example, `srijika backend workspace add shop --app support` adds a dashboard and updates the saved app list. For the Go example, `srijika.backend.json` contains these values.

```json
{
  "version": 1,
  "target": "go",
  "mode": "hybrid",
  "adapter": "custom",
  "database": "postgres",
  "auth": "custom",
  "apps": []
}
```

```sh
node "$cli" backend workspace create "$work/replay" --config "$work/desk/srijika.backend.json"
cmp "$work/desk/srijika.backend.json" "$work/replay/srijika.backend.json"
```

Use `--config` alone with an absolute path or a path relative to the current directory. Supply a regular JSON file up to 64 KiB with exactly the seven fields shown. Pin the CLI build with the configuration for repeatable scaffolding. Keep credentials separate. Replay creates a fresh template and leaves your application edits, data and migration history in the original workspace.

## Check the Rust starter before packaging

The CLI bundles only reviewed paths from [the starter input list](../packages/cli/scripts/workspace-inputs.json). When adding a Rust runtime module, include its source and any nested test modules in that list. Run the [starter checks](../packages/cli/test/workspace-rust.test.ts) from the repository root before building a new package.

```sh
pnpm --filter @srijika/cli exec vitest run --config vitest.config.ts test/workspace-rust.test.ts
```

The file comparison checks the hybrid PostgreSQL starter without Cargo. Set `SRIJIKA_TEST_RUST=1` for the locked build and dispatch tests as well.
