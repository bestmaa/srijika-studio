# Choose a backend and run it locally

Start with the code you want to keep. An existing service can adopt the structure checks alone. For a new API, use managed resources for the standard operations. Choose hybrid when a business action needs its own implementation.

## What you can install

**0.11.0 baseline.** The npm release `@srijika/cli@0.11.0` supports the [TypeScript workspace](BACKEND_WORKSPACE.md), Hono, account setup and [local or hosted databases](BACKEND_DATABASE_SETUP.md). For a project on that version, follow the [upgrade rehearsal](BACKEND_UPGRADE.md) before changing CLI versions.

**0.12.0 projects.** Keep this version for TypeScript, Go or Rust if you do not need Python. Run `backend workspace options` to see the 21 original profiles. Review the [upgrade rehearsal](BACKEND_UPGRADE.md) on a copy before changing a TypeScript project.

**0.13.0 projects.** This release added Python to the TypeScript, Rust and Go targets.

**0.23.0.** [Install the CLI from npm](#install-from-npm) or [pack the checkout](#install-the-candidate). Use the matching CLI, MCP server and VS Code extension. The [walkthrough](INSPECTION.md) covers [strict workspace checks](STRICT-WORKSPACES.md), [feature sets](FEATURE-SETS.md) and [resource workflows](RESOURCE-WORKFLOW.md).

**Python.** Choose a package that lists Python in `backend workspace options`. Follow the [Python quickstarts](BACKEND_PYTHON_PATHS.md) for plain packages, a custom host, ASGI, WSGI, optional FastAPI or a separate worker. Use the matching CLI, VS Code extension and MCP server.

## Capability matrix

| Target     | Default HTTP host | Custom path                                                          | Data in managed and hybrid modes | Required on the API host                                   |
| ---------- | ----------------- | -------------------------------------------------------------------- | -------------------------------- | ---------------------------------------------------------- |
| TypeScript | Hono on Node.js   | Node HTTP starter or [your own adapter](BACKEND_FRAMEWORK_CHOICE.md) | PGlite, SQLite, PostgreSQL       | Node.js, matching CLI and application dependencies         |
| Rust       | Axum with Tokio   | Editable router function, supply its listener                        | PostgreSQL, SQLite               | Compiled executable and its platform libraries             |
| Go         | `net/http`        | Editable router registration                                         | PostgreSQL, SQLite               | Compiled executable and any linked libraries               |
| Python     | ASGI with Uvicorn | WSGI, optional FastAPI or [custom host](BACKEND_PYTHON_ADAPTERS.md)  | SQLite, PostgreSQL               | Python 3.11+ and the selected host and driver dependencies |

All four HTTP starters support the first owner, URL grants and a [static admin](BACKEND_STATIC_ADMIN.md). The custom TypeScript host also supports built-in accounts and the hosted admin. Custom Go supports non-admin dashboards. The custom Rust router supplies no HTTP listener. Select `--adapter none` for direct dispatch without an HTTP service. See [supported combinations](BACKEND_SELECTION.md) for the full matrix and configuration replay.

Use Node.js to run the CLI, generate code, apply migrations and build static admin assets. Building the CLI from source also requires pnpm. Compile native servers with Go or Rust. The [SQLite builds](BACKEND_NATIVE_SQLITE.md) also need a C compiler.

A deployed Go, Rust or Python API can serve the [static admin](BACKEND_STATIC_ADMIN.md#build-the-public-files) without Node.js. The current source build emits six files by default. Use `--bundle` when building from source for a 0.23.0 host. The published 0.23.0 CLI produces four files without that flag. Supply the executable, linked libraries, database configuration, approved migration history and storage. The TypeScript API and a separately hosted Next.js dashboard each need a Node.js runtime.

## Install the candidate

Use Bash on Linux or WSL from the 0.23.0 checkout with Node.js 22.23.4, pnpm 11.18.0 and npm. Keep one shell open. Each quickstart uses a different subdirectory of the temporary installation. The extra router and type packages support these examples.

```sh
pnpm install --frozen-lockfile
pnpm cli:build
work="$(mktemp -d)"
(cd packages/cli && npm pack --offline --ignore-scripts --pack-destination "$work")
printf '%s\n' '{"private":true,"type":"module"}' > "$work/package.json"
(cd "$work" && npm install --prefix "$work" --ignore-scripts --no-audit --no-fund --omit=optional --save-exact \
  ./srijika-cli-*.tgz typescript@6.0.3 @types/node@22.19.21 radix3@1.1.2)
cli="$work/node_modules/@srijika/cli/dist/cli.mjs"
mkdir "$work"/{adapter,managed,native,upgrade}
node "$cli" --version
node "$cli" backend workspace options --json
```

Expect 34 profiles on a Python-enabled build. TypeScript, Rust and Go have seven each. Python adds 13. The examples use the installed CLI and type packages from the parent folder. If installing workspace dependencies separately, pin the same archive for the workspace CLI. Keep the scratch project private. It can contain local setup codes, sessions and SQLite files.

<a id="install-from-npm-after-publication"></a>

## Install from npm

Run these commands in a fresh Bash shell with Node.js 22.23.4 and npm. The quickstarts use this private installation. The upgrade rehearsal and repository examples still need the matching checkout.

```sh
work="$(mktemp -d)"
printf '%s\n' '{"private":true,"type":"module"}' > "$work/package.json"
(cd "$work" && npm install --prefix "$work" --ignore-scripts --no-audit --no-fund --omit=optional --save-exact \
  @srijika/cli@0.23.0 typescript@6.0.3 @types/node@22.19.21 radix3@1.1.2)
cli="$work/node_modules/@srijika/cli/dist/cli.mjs"
mkdir "$work"/{adapter,managed,native,upgrade}
node "$cli" --version
node "$cli" backend workspace options --json
```

Confirm the installed version before creating a project. If you see only 21 profiles, check which CLI executable you are running. A 0.23.0 installation must list all 34. Keep `cli` and `work` in this shell. If you already have the CLI installed in a project, `./node_modules/.bin/srijika backend workspace options` lists the choices for that installation.

## Architecture-only quickstart

Choose this path if your library already handles requests, authentication and storage.

```sh
node "$cli" backend workspace create "$work/structure" --target typescript --mode architecture-only
node "$cli" backend check "$work/structure/apps/api" --architecture-only --target typescript
```

The check reports one file and zero dependencies. Open `apps/api/src/features/orders/public.ts`. A feature owns its operations and their private helpers. Other features use the public entry. Put deliberately reusable code under `src/shared`. Keep each checked handwritten file within 28 meaningful lines. Imports and closing delimiters count. Blank and comment-only lines are free. Move a helper to a separate file within its owner when the 29th line triggers a diagnostic.

The [independent router quickstart](BACKEND_FRAMEWORK_CHOICE.md) uses an unlisted library, exercises the boundary checks and adds a third-party adapter. Run [conformance checks](BACKEND_ADAPTER_TESTS.md) before claiming support for an operation or capability.

## Managed quickstart

Build an Orders API with Hono, local SQLite and the first-owner flow.

```sh
shop="$work/managed/shop"
api="$shop/apps/api"
node "$cli" backend workspace create "$shop" --target typescript --mode managed --database sqlite --apps admin
node "$cli" backend check "$api"
node "$cli" backend migrate plan "$api"
```

The new project has nine resources including account infrastructure. Inspect `migrations/srijika/000001/up.sql` under the API. Check that the proposed SQL creates only the expected tables in the local example.

```sh
node "$cli" backend migrate apply "$api"
node "$cli" backend migrate inspect "$api"
node "$cli" backend export "$api"
node "$cli" backend impact "$shop" --node orders/field/note --direction downstream --limit 50
node "$cli" backend admin build "$shop" --out "$work/managed/panel"
SRIJIKA_ADMIN_DIST="$work/managed/panel" SRIJIKA_LOCAL_HTTP=1 \
  node "$cli" backend serve "$api" --port 3000
```

Expect migration `000001` applied and no pending migrations. Changing `note` reaches `orders/client/list` and `screen/admin/orders`. The [impact guide](BACKEND_IMPACT_GRAPH.md) explains dependency paths, VS Code and explicit test links. Use [project context](CONTEXT.md) for a bounded change review.

1. Open `http://127.0.0.1:3000/admin`. Use the one-time code from `apps/api/.srijika/owner-setup.txt` on the server. Enter the first owner's username and password, save the recovery code privately and sign in. The password is entered in the browser.
2. Under **Team access**, create a staff login. Create a role with only `GET /api/orders` in **Roles & API access** and assign it under `global`. The role can list orders. Creating an order or opening the admin requires separate grants. See [role examples](BACKEND_ADMIN.md).
3. Take `client.mjs` and `client.d.mts` from the directory printed by `backend export` for an [independent frontend](BACKEND_PUBLIC_API.md). Use the public OpenAPI file for a different language. Keep application tokens on a trusted server. A browser using cookies needs an appropriate origin and cookie policy.
4. Stop the server. To keep the same account-backed API and remove the admin mount, restart as shown below. Local HTTP is for loopback exercises. Use HTTPS in production.

```sh
SRIJIKA_ADMIN_ENABLED=false SRIJIKA_LOCAL_HTTP=1 node "$cli" backend serve "$api" --port 3000
```

The admin path returns 404. An existing signed-in reader can still list orders and gets 403 when writing. For a new headless service with your own identity provider, omit `--apps` and select `--auth custom`. Implement authentication and policies in `srijika.server.ts`.

## Hybrid quickstart

Keep the common resources and write a business operation. Start with the [native quickstart](BACKEND_NATIVE_QUICKSTART.md) for complete build, request and shutdown commands. It uses these two projects. Create each only once.

```sh
node "$cli" backend workspace create "$work/native/go" --target go --mode hybrid --database sqlite
node "$cli" backend workspace create "$work/native/rust" --target rust --mode hybrid --database sqlite
```

Read the shared Orders declaration and locate `orders.cancel` in `srijika.bindings.json` under each API. Edit the feature's implementation and its owned helpers. Keep the operation ID, authorization, inputs and return shape stable when porting it. A policy and an alias can each require a grant. Verify a duplicate request returns the original effect and a forbidden one changes nothing. Treat the generated files under `.srijika/generated` as replaceable. Regenerate them through a [reviewed plan](BACKEND_GENERATION.md).

## Choose a database and plan a switch

- **No database server yet.** Start with SQLite on any starter. TypeScript also offers embedded PGlite. Stop writers, back up the local database and review the [transfer to PostgreSQL](BACKEND_DATABASE_SETUP.md). Follow the [native SQLite limits](BACKEND_NATIVE_SQLITE.md) for native applications.
- **New PostgreSQL database.** Provision a database and roles, use `--database postgres` and review the migration SQL. Keep the privileged migration URL separate from the API login. Verify [the shared migration history](BACKEND_POSTGRES.md) with the restricted account.
- **Existing PostgreSQL database.** Restore a staging copy first. [Discover and review the mapping](BACKEND_DISCOVERY.md) using read-only access. Your existing service keeps ownership of those tables. Adoption alone creates no routes, grants or migrations.
- **Changing hosts.** Pin the current API and client, compare the candidate public contract and check migration history. A runtime-only switch should require no SQL. Drain writes, switch the upstream and reconcile the same requests and sessions. If validation fails, point back to the previous executable with its matching configuration. See the [Rust rollout](BACKEND_RUST_ROLLOUT.md) and [Go return path](BACKEND_GO_ROLLOUT.md). For Python, [rehearse the return to Hono](BACKEND_PYTHON_RESTAURANT.md). Schema changes need their own recovery plan.

Use [measured API and worker performance](BACKEND_BENCHMARKS.md) to identify the workload that matters. The [restaurant pilot](BACKEND_RESTAURANT.md) checks an open ticket, concurrent updates, role grants and stock across all three hosts. Both exercises document their limits.

## Verify the examples

From the repository root run `pnpm test:backend-guides` with the native toolchains installed and npm registry access. The test builds and installs a fresh tarball, reports its digest, checks the profile matrix, exercises a third-party router and verifies the managed and native examples. It also checks the 0.11.0 upgrade with preserved data, source, migration history and existing clients. It creates its own temporary directories, independent of the manual walkthrough. To include the optional HTTP environments, follow [Verify the installed Python examples](BACKEND_PYTHON_PATHS.md#verify-the-installed-examples).
