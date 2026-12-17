# Editable service modules

Run `srijika help` with CLI 0.11.0 to see module names under `add`.
Use Node 22.18+ for direct TypeScript imports. Keep server source and lock files
under version control. Stop the local API before running database setup.

A new `backend workspace create` project with `--apps admin` already includes auth, roles and audit. Follow [first-owner setup](https://srijika.com/docs/backend/#create-the-first-owner) for that workflow. The installation example below is for adding modules to an API you manage yourself.

## Preview one module

Start in an empty directory, run `srijika backend init --database sqlite`, and then run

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

In an existing workspace run `pnpm --filter api add -D -E @srijika/cli@0.11.0`.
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

Every manifest has a version, dependencies, typed resource fields and editable
files. To author one in the repository, implement `ModuleDefinition`, add it to
`catalog.ts` and list its name in the engine module entry point. Use a literal
route table, one public entry per capability, and no more than 28 lines per
authored server file. Test with a fresh database and a previous installation.

Run the same preview to upgrade. Review the entire dependency set. Unchanged
templates keep local edits, while simultaneous template and local edits block
the plan. Unknown collisions also block installation. Save local changes in
version control, restore the last generated file, re-preview, then merge your
customization onto the new source. Never bypass the checks by editing hashes.
A stale ID cannot apply. Cancel by discarding the preview. On a failed write
the installer attempts to restore renamed files and remove files it created.
If interrupted inspect `.bak` files and restore your last commit before retrying.

To remove a module first remove dependents. Remove its entry from the router,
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
streaming storage in source builds, Go and Rust examples, and how to move
existing objects while keeping the same file IDs and content URLs.

`srijika add file-upload` uses roles. Set `SRIJIKA_FILE_ROOT` to a dedicated
absolute path outside any static web root. Alternatively implement
`ObjectStore` in the owned `file-upload/store.ts` and call `useStore` at
server startup. Keep the bucket private. Use unique object keys and an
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
shows how source builds publish committed notifications, retry failed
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
