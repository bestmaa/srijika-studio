# Editable service modules

Use the [local module workflow](MODULE-COMMANDS.md) in CLI 0.31.0 to inspect an installation, [pause routes](MODULE-ACTIVATION.md), [remove a module or take ownership](MODULE-LIFECYCLE.md). [Portable manifests](PORTABLE-MODULES.md) describe packages for offline checks. The existing `srijika add` installation workflow remains available.

The development catalog includes [application and game services](APPLICATION-GAME-SERVICES.md) with editable clients, local simulations, verified score entry, reward claims and multiplayer rooms. Check `srijika add --list` for support in your installed version.

See [feature selections](FEATURE-SETS.md) for a combined preview and installation, including local billing and payroll starters.

Run `srijika add --list` with [CLI 0.31.0](https://srijika.com/reference/backend_paths/#install-from-npm) to see which modules support each target.
On the 0.11.0 baseline, use `srijika help` to list TypeScript modules.
Use Node 22.18+ for direct TypeScript imports. Keep server source and lock files
under version control. Stop the local API before running database setup.

A new `backend workspace create` project with `--auth builtin --apps admin` already includes auth, roles and audit. Follow [first-owner setup](https://srijika.com/docs/backend/#create-the-first-owner) for that workflow. Choose the installation steps for your server language.

## Module support by target

Run `srijika add --list --json` from any directory. Each item in `modules` includes `name`, `version`, `depends` and four entries in `targets`. Read `targets.go.kind`, `targets.go.requires` and `targets.go.ui` for Go, or use the `rust`, `python` or `typescript` key. See [Python modules and providers](BACKEND_PYTHON_MODULES.md) for supported operations, binding examples and the upgrade check.

| Module          | Version | Depends on | TypeScript           | Go and Rust                               | Extra native binding |
| --------------- | ------- | ---------- | -------------------- | ----------------------------------------- | -------------------- |
| `auth`          | 2       | —          | Routes and page      | Built-in sessions and accounts            | —                    |
| `roles`         | 2       | `auth`     | Routes and page      | Built-in role checks                      | —                    |
| `audit`         | 1       | `roles`    | Routes and page      | Built-in activity history                 | —                    |
| `settings`      | 1       | `roles`    | Routes and page      | Read and save settings                    | —                    |
| `file-upload`   | 2       | `roles`    | Routes               | Store a private file and its metadata     | `files`              |
| `notifications` | 2       | `roles`    | Routes and page      | Enqueue and deliver a notice              | `delivery`           |
| `reporting`     | 1       | `roles`    | Routes and page      | Total sales for a department and currency | —                    |
| `inventory`     | 1       | `roles`    | Routes               | Read balances and record signed movements | —                    |
| `billing`       | 1       | `auth`     | Owner ledger routes  | Unsupported                               | —                    |
| `payroll`       | 1       | `auth`     | Owner payroll routes | Unsupported                               | —                    |
| `payments`      | 1       | `auth`     | Routes and client    | Unsupported                               | —                    |
| `messaging`     | 1       | `auth`     | Routes and client    | Unsupported                               | —                    |
| `subscriptions` | 1       | `auth`     | Routes and client    | Unsupported                               | —                    |
| `leaderboard`   | 1       | `auth`     | Routes and client    | Unsupported                               | —                    |
| `rewards`       | 1       | `auth`     | Routes and client    | Unsupported                               | —                    |
| `lobby`         | 1       | `auth`     | Routes and client    | Unsupported                               | —                    |

TypeScript installs editable handlers (`routes`). The `ui` flag identifies modules with an optional page for an existing dashboard. Go and Rust require a managed or hybrid workspace with `--auth builtin --apps admin`. These targets reuse the existing identity, roles and audit implementation (`builtin`). Other native modules install callable functions (`operations`). They start private. The application decides whether to expose them through a command, a route or an existing action. A target marked `unsupported` cannot be installed. On TypeScript, `--ui` skips the page for modules with `ui: false`. The HTTP examples later in this guide describe the TypeScript router.

## Install a native module

Start at the repository root in Linux or WSL. Keep these commands in one shell. Set `target=rust` to run the Rust version instead. For an existing project set `project` to its workspace directory and skip creation. The installer reads the saved target from `srijika.backend.json`. After a SQLite to PostgreSQL transfer, the active driver in `srijika.database.json` selects the migration SQL. Native installation excludes dashboard scaffolding, so omit `--ui`.

```sh
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
target=go
project="$(mktemp -d)/shop"
node "$cli" backend workspace create "$project" --target "$target" --database sqlite --auth builtin --apps admin
node "$cli" add settings --project "$project" --app api --dry-run --json
```

Check `target`, the ordered `modules`, file paths, statuses, proposed source, registration instructions and `migration.sql`. The `migration.script` field shows the SQL as the migration planner will render it. The `*.resource.ts` files are shared schema declarations. Native plans keep the executable handlers in the selected language. A preview writes nothing. Resolve any conflicts and replace `MODULE_PLAN_ID` with the reviewed `planId` before proceeding.

```sh
node "$cli" add settings --project "$project" --app api --plan-id MODULE_PLAN_ID
cd "$project"
api=apps/api
node "$cli" backend migrate plan "$api" --target "$target" --dry-run
node "$cli" backend migrate plan "$api" --target "$target"
```

Module installation changes source only. Stop the local API. Review the migration files under `apps/api/migrations/srijika` and back up existing data before applying. On PostgreSQL, follow the [migration review and role instructions](https://srijika.com/reference/backend_postgres/) for production. On the disposable SQLite project, continue with the following commands.

```sh
node "$cli" backend migrate apply "$api"
node "$cli" backend migrate inspect "$api"
node "$cli" backend generate "$api" --generator "${target}-postgres" --json
```

Check that no migrations are pending and review the generated changes. Use the generator's own `planId` in place of `GENERATION_PLAN_ID`. The same generator supports SQLite and PostgreSQL.

```sh
node "$cli" backend generate "$api" --generator "${target}-postgres" --apply GENERATION_PLAN_ID
if [ "$target" = go ]; then
  (cd "$api" && go test -mod=readonly ./src/shared/modules/...)
else
  cargo check --locked --manifest-path "$api/Cargo.toml"
fi
```

### Call an operation

Supply a database transaction and the verified account from the host. The operations check for an active owner. Keep that check when adding a route. Never accept the account or an owner flag from the request body. For example, to save the dark theme inside a transaction, use the settings package under `apps/api/src/shared/modules/settings`.

- **Go** calls `settings.Save(tx, user, "theme", "dark")` and returns the error to the transaction owner. Read settings with `settings.Read(tx, user)`.
- **Rust** calls `modules::settings::save(tx, &user, "theme", "dark").await?`. Read with `modules::settings::read(tx, &user).await?`. Import `srijika_orders::modules` in the binary. The installer creates `src/lib.rs` and `src/shared/mod.rs` when both entry points are free. If you already own either, put `pub mod modules;` in your shared entry point (`src/shared/mod.rs` or `src/shared.rs`). Expose it with `pub mod shared;` and `pub use shared::modules;` in `src/lib.rs` before building.

Compile the host, then test a permitted and a denied account before making an endpoint public. A module name with a hyphen uses an underscore in native directories, for example `file_upload`.

### Declare a file or delivery provider

Create the provider in the API's `src/shared/` tree before previewing the module. Add `apps/api/srijika.module-providers.json`. This Go example declares both bindings. Keep only the entries your installed modules need.

```json
{
  "version": 1,
  "files": { "file": "src/shared/adapters/files.go", "symbol": "NewStore" },
  "delivery": { "file": "src/shared/adapters/delivery.go", "symbol": "NewSender" }
}
```

Each path is relative to the API and follows `src/shared/<directory>/<file>`. Use a directory other than `modules` or `node_modules` and avoid test files. Use exported Go functions or, for Rust, paths ending in `.rs` and the names of `pub fn` or `pub async fn` functions. Preview checks the source and symbol without calling the provider. Construct it in trusted host code, pass it into the operation and compile the call against the installed interface. A successful preview cannot validate credentials or connectivity.

- **Files** require private, create-only storage and idempotent deletion. In Go, retain the receipt from `fileupload.Upload` and use `File.Rollback` after a confirmed rollback. In Rust, pass a fresh `file_upload::Pending` to `store` and retain a clone for `discard` after a confirmed rollback. If the commit outcome is unknown, reconcile the object and row before deletion. See [file providers](https://srijika.com/reference/backend_files/).
- **Notifications** require a sender that honors the notice ID as an idempotency key. Use `notifications.Enqueue` in Go or `notifications::enqueue` in Rust in the order transaction. Call `Deliver` or `deliver` from a worker only after commit. See [background jobs](https://srijika.com/reference/backend_queues/).

## Preview one module

For a **TypeScript** API, start in an empty directory. Run `srijika backend init --database sqlite`, and then run

```sh
srijika add auth --dry-run --json
srijika add auth --plan-id <reviewed-plan-id>
srijika backend setup .
```

Replace the placeholder with the returned `planId`. Preview is the default.
Omit `--json` for a summary. Compare the proposed `source` with your local
copy of each file, including the SQL in `migration.sql`. Applying installs
source only. Review the database plan separately and apply it using the
instructions returned by setup. Only then start `srijika backend serve .`.

For a service workspace use `srijika add auth --project . --app api --ui dashboard`
and repeat those flags with `--plan-id`. The dashboard must exist. Omit `--ui`
for API-only installs. UI examples use a same-origin reverse proxy for `/api`.
Enable TypeScript and React types in the Next app before using a TSX page.

The installer creates `src/features/<table>/<table>.resource.ts` files
with no automatic CRUD routes. Each module owns its handlers under
`src/shared/modules/<name>/`. Their public entry point is
`src/shared/modules/index.ts`. If a server file already exists it is preserved.
Add these bindings to your existing default export and keep your own
`authenticate` and application policies.

```ts
import { modules } from './src/shared/modules/index.ts';

export default { authenticate, policies, modules };
```

### Upgrade an existing workspace

Pin the CLI in the API package.
Run `pnpm --filter api add -E @srijika/cli@0.31.0` if the CLI runs your production
service. Add `-D` only if you use it exclusively during development and builds.
Keep `import type { RuntimeBindings } from '@srijika/cli/backend'` in the API
server. If you copied a preview declaration into your project, switch back
to that package import and remove the temporary declaration. Keep the
module registration. Run the API type check before restarting the service.
A TS2353 error for `modules` usually indicates the workspace still uses
the 0.9.1 declarations. Verify with `pnpm --filter api exec srijika --version`.

The module router has its own identity provider. Installing a module never
grants access to an existing resource. The default module handler runs in
a single transaction. A failed response rolls back the writes. PostgreSQL
uses a transaction-scoped lock for module requests and SQLite uses an
immediate transaction. Keep work short. Benchmark high-throughput workloads
before narrowing the lock to individual business keys.

## Updating and removing

### Add independent business logic

For a project-only feature, put new code in its own feature directory and call the installed module through its public functions. For example, a restaurant can permit only its own palette before saving settings. Keep the account check and save in the same transaction. Test rejection and rollback. To change the implementation itself, edit the installed source and keep your changes in version control. Rebuild the host after changes.

To add a reusable module to a source build, work under `packages/developer-engine/src/backend/modules/`. Define a `ModuleDefinition` with a distinct name, version, dependencies, resource fields and TypeScript files. Add it to `catalog.ts` and the module names in `index.ts`. Declare the supported targets and required providers in `support.ts`. Supply native source templates for supported native operations. Keep one public entry per capability, literal TypeScript routes and at most 28 meaningful lines per authored server file. Test the matrix, a new installation, an upgrade with local edits, missing prerequisites and rollback before advertising support.

### Review upgrades and removals

Run the same preview to upgrade. Review the entire dependency set. Unchanged
templates keep local edits, while simultaneous template and local edits block
the plan. Unknown collisions also block installation. Save local changes in
version control, restore the last generated file, re-preview, then merge your
customization onto the new source. Never bypass the checks by editing hashes.
A stale ID cannot apply. Cancel by discarding the preview. On a failed write
the installer attempts to restore renamed files and remove files it created.
If interrupted inspect `.bak` files and restore your last commit before retrying.

To remove a module first remove dependents. Keep built-in native identity resources in place. Remove its entry from the router,
handler imports and optional dashboard page. Remove only its corresponding
version and file records from `srijika.modules.json` after reviewing the diff.
Keep shared helpers still used by other modules. Removing a resource can drop
data. Back up first and review a new migration. Never edit applied history.

## Accounts and sessions

For the **built-in admin**, open `/admin` and use the installation code in `apps/api/.srijika/owner-setup.txt`. The generated server connects these modules to session and route checks. Owners use **Team access** to grant `admin.access`, `admin.graph` and individual methods and paths through roles in the `global` department.

For **standalone auth** installed with `srijika add auth` and the default module router, set a random one-time `SRIJIKA_INITIAL_OWNER` of at least 32 characters in the API environment.
Use HTTPS, or explicitly set `SRIJIKA_LOCAL_HTTP=1` only on development loopback.
For a proxy, set `SRIJIKA_ORIGIN` to the exact public origin. Send JSON to
`POST /api/_modules/auth/bootstrap` with `setup` matching that environment
value, a `username` and a `password` of 12 to 256 characters. This only works
before the first account. Remove the setup value and restart. No account or
password is shipped. Apply rate limits at your ingress before production.

All paths below are relative to `/api/_modules/`. POST bodies use JSON.
`auth/sign-in` takes username and password and sets a session cookie. Fetch
`GET auth/me` to obtain the public identity (id, username, owner).
`POST auth/sign-out` takes an empty object. Sessions expire after eight hours.
An owner can list accounts with `GET auth/list`, add a username and password
using `POST auth/create`, change a password via `POST auth/reset` and toggle
`active` or `owner` via the corresponding POST route using a username and
boolean. Changes revoke the affected sessions. Keep an active owner.

To adopt a trusted identity provider for module requests use `createModules({ identity })`.
The async function takes a request and database connection, and returns a
verified identity or null. Align the IDs with your membership records.
Remove local authentication routes from your owned registry if the external
provider is authoritative. Never accept owner flags from a browser. If the application also uses the admin, update the service identity, route and admin bindings together. The module callback alone applies only to module requests.

## Departments and roles

`srijika add roles` includes auth. Owners can use the dashboard at
`/modules/roles` or send the same requests directly. Create the account first,
then POST these JSON bodies to the corresponding paths.

| Path               | Body                                                                 |
| ------------------ | -------------------------------------------------------------------- |
| `roles/department` | `{"name":"kitchen"}`                                                 |
| `roles/role`       | `{"name":"Cook","permissions":["inventory.read","inventory.write"]}` |
| `roles/assign`     | `{"username":"sam","department":"kitchen","roles":["Cook"]}`         |

Assignment replaces roles for one account in one department. Use an empty
list to revoke them. An invalid role rolls back the entire change.
Use `GET roles/list` as owner for allowed codes. In the standalone audit module, `audit.read` requires assignment in a department named `global`. The built-in admin reserves audit access for owners.
`GET roles/matrix` shows current grants. An owner can pass `?username=sam`.
Change an account's owner flag with `POST auth/owner` and the username and
boolean `owner`. Changing a role replaces its permissions for all members.
Use the exported `Permission` and `Grant` types from the owned policy file
to build a custom matrix. An external identity's stable ID must map to an
active account, or supply a custom `authorize` callback to `createModules`.

## Activity history

`srijika add audit` includes roles. The router records successful module
POSTs with a target in the same transaction. Store only an actor ID, event
name, subject ID, UTC timestamp and correlation ID. Pass opaque identifiers
to `record(db, actor, event, subject, correlation)` in a custom action.
Reuse the correlation ID to deduplicate retries. Keep credentials, session
values and request bodies out of all five fields.

Require `audit.read` globally for `GET audit/list?event=roles.assign`,
`GET audit/export` or the optional `/modules/audit` page. Filter by actor,
event, subject or correlation to see the latest 1,000 matching rows.
The export is a JSON download with the same allowlist. To retain only the
last 90 days, review and back up the timeline, then POST `{"days":90}`
to `audit/purge` with global `audit.purge`. The audit page asks you to confirm the number of days to keep before permanently deleting older activity.

## Branding and settings

`srijika add settings --app api --ui dashboard` adds a live preview at
`/modules/settings` to an existing service workspace. Only owners can read
the full list or save and reset individual fields. For a light page use dark
text on white. Reserve the palette color for accents.

```js
const response = await fetch('/api/_modules/settings/public');
if (!response.ok) throw new Error('Brand unavailable');
const { data } = await response.json();
document.title = data.name;
document.documentElement.style.setProperty('--accent', data.palette);
```

The projection includes name, logo, palette, font and theme. Navigation is
private. POST `{"name":"name","value":"Juniper"}` to `settings/save`.
Set the logo to a same-origin public image path or a trusted HTTPS URL.
Use a public file reference for a managed logo. Avoid private storage URLs.
POST `{"name":"theme"}` to `settings/reset` to reset just the theme.
For an external owner policy, derive the owner flag from your verified
identity callback.

## Files

The [file provider guide](https://srijika.com/reference/backend_files/) covers
streaming storage in CLI 0.31.0, Go and Rust examples, and how to move
existing objects while keeping the same file IDs and content URLs.

`srijika add file-upload` uses roles. Set `SRIJIKA_FILE_ROOT` to a dedicated
absolute path outside any static web root. For custom storage in module v2,
implement `FileProvider` and call `useProvider` from `file-upload/store.ts`
at startup. Existing `ObjectStore` implementations can still use `useStore`.
Keep the bucket private. Use unique object keys and an
idempotent delete. Configure a reconciliation job for orphaned objects if
the process can exit between object storage and database commit.

With global `files.write`, POST `{"mime":"text/plain","base64":"bWVudQ=="}`
to `file-upload/upload`. A private text document requires global `files.read`
to fetch `GET file-upload/content?id=<id>`. The module checks UTF-8 text or
a PNG signature and a maximum of 512 KiB decoded. Add an image decoder for
pixel-level validation. Only owners may set `published:true` for a PNG.
Use that public content URL in a logo setting.

Use `FileRef` to keep the returned id, type, size and publication flag.
Register each use via `file-upload/attach` with `id` and a unique `reference`.
Remove the same reference with `file-upload/detach`. All uses must be
released before `file-upload/delete` with an id, or `file-upload/replace`
with an id and new upload fields. Replacement keeps the id and retires
the old object after commit.

## Notifications

The [background job guide](https://srijika.com/reference/backend_queues/)
shows how to use `@srijika/cli/queue` to publish committed notifications, retry failed
deliveries and resume pending jobs after a restart. With the version 2
publisher configured and global `notifications.deliver` access, send
`POST notifications/replay` with `{}` and follow `data.next` to recover
unpublished notices through the running API.

`srijika add notifications` includes roles. With global `notifications.send`,
POST `{"username":"sam","event":"ticket-27-ready","order":"27","status":"ready"}`
to `notifications/send`. A recipient can preview the rendered message at
`GET notifications/inbox`, POST the id to `notifications/read`, or POST
`{"enabled":false}` to `notifications/preferences`. Read the current choice with `GET notifications/preferences`. The optional `/modules/notifications` page combines the inbox, read state and delivery preference. A repeated event for
that recipient returns the existing ID. Use `enqueue` inside the caller's
transaction to avoid sending rolled-back changes.

External delivery is opt-in. Call `useDelivery` from the owned worker
with an async provider accepting recipient ID, message and idempotency key.
Use that key at the provider. With global `notifications.deliver`, issue
`POST notifications/deliver` with an empty JSON object from a scheduled worker
to process one queued message. Bound provider timeouts since the module
transaction holds a lock. Back off between worker calls. A failure leaves
the job queued until the third attempt. After repairing the provider, POST
the returned job ID to `notifications/retry` to requeue a failed delivery.

## Sales reporting

`srijika add reporting` includes roles and an optional dashboard chart.
Use department-scoped `reports.write` to POST entries to `reporting/entry`.
One entry can look like this.

```json
{
  "department": "floor",
  "ticket": "bill-42",
  "currency": "INR",
  "category": "Food",
  "amount": 12500,
  "occurred": "2026-02-01T18:30:00Z"
}
```

Amounts use integer minor units. Record returns as separate entries with
unique ticket IDs and negative amounts. With `reports.read` in the same
department, request
`GET reporting/summary?department=floor&currency=INR&zone=Asia%2FKolkata&start=2026-02-02&end=2026-02-03`.
This includes both local dates. The first day has 12,500 paise and the second
day has zero. Use `group=category`, an exact `category` filter, and
`limit` and `offset` to page results. Send the same filter to `reporting/entries`
for drill-down or `reporting/export` for the unpaginated CSV summary.
The starter limits each query to 366 days and 50,000 candidate entries.

Use `srijika backend export` to generate `DatabaseRows['sales']` in the
server-only `rows.ts`. When adding a custom metric, use this generated type
for the input in `reporting/summary.ts`. For example, track refunds by
adding only negative amounts to a second BigInt accumulator. Extend the
`Total` shape, CSV columns and `decodeTotals` together. The owned decoder
validates the public response envelope and keeps totals as decimal strings
to avoid rounding. Keep private entry data out of the dashboard.

## Inventory ledger

`srijika add inventory` uses roles. As owner register units, locations
and items first. Locations map to equally named departments for staff
permissions. Grant `inventory.read` and `inventory.write` separately.
Transfers require write permission in both locations.

| POST path            | JSON body                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------- |
| `inventory/unit`     | `{"name":"kg","places":3}`                                                                  |
| `inventory/location` | `{"name":"kitchen"}`                                                                        |
| `inventory/location` | `{"name":"store"}`                                                                          |
| `inventory/item`     | `{"sku":"rice","unit":"kg","minimum":"0.500"}`                                              |
| `inventory/receipt`  | `{"ticket":"delivery-1","sku":"rice","location":"store","quantity":"5.000"}`                |
| `inventory/transfer` | `{"ticket":"issue-1","sku":"rice","location":"store","other":"kitchen","quantity":"1.500"}` |
| `inventory/consume`  | `{"ticket":"meal-1","sku":"rice","location":"kitchen","quantity":"0.250"}`                  |
| `inventory/count`    | `{"ticket":"check-1","sku":"rice","location":"kitchen","quantity":"1.200"}`                 |
| `inventory/reverse`  | `{"ticket":"undo-1","original":"check-1"}`                                                  |

`GET inventory/balance?sku=rice&location=kitchen` now returns `1.250` kg.
Compare that result with the sum of the signed deltas at `inventory/ledger`
using the same query parameters. Quantities are decimal strings with up to
the unit's configured precision (0 to 6 places). Storage uses integer units
and rejects negative stock or balances over 2,147,483,647 minor units.
A ticket identifies a single movement. Retry with identical fields and
the same actor to obtain the existing receipt. A reversal appends an inverse
movement once. Counts record the adjustment relative to the current ledger.

To extend with spoilage, add a movement kind in `inventory/intent.ts`, give
it a negative delta and register an explicit POST handler. Reuse the
balance checks and replay tests. For low stock, pass a callback to
`onLowStock` in `inventory/balance.ts`. Use the supplied transaction
to queue a notification and deliver it only after commit.
