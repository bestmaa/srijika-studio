# Set up the first owner with Go

Use the [Go Orders host](../examples/go-postgres/README.md) with a PostgreSQL workspace and the generated Next admin. On an empty installation, `/admin` opens **Create your first owner**. Choose the username and password in the browser. The API checks a private installation code on the server. There is no default password.

For an existing workspace, skip the example creation steps. Start with [compatibility checks](#switch-an-existing-installation).

To serve the panel on the Go API port, use the [static admin guide](BACKEND_STATIC_ADMIN.md). It uses the same built-in accounts.

## Verify setup in a temporary workspace

On Linux or WSL, use a non-root account with the [workspace dependencies](DEVELOPMENT.md), Go 1.25 or newer, PostgreSQL server tools and Playwright Chromium. Follow [Generate and build](BACKEND_GO_OPERATIONS.md#generate-and-build) in the Go Orders guide. Stop after building the binary. Keep the same shell at the repository root with `repo`, `cli`, `work`, `api` and `bin` set.

The Go workspace includes [go-identity](../packages/go-identity/go.mod), which uses `golang.org/x/crypto/scrypt` for compatible password verification. The Go API runs without Node.js. Next runs as a separate frontend.

```sh
export SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)"
node --experimental-strip-types tests/e2e/rust-owner.ts "$bin" --go
```

The [browser check](../tests/e2e/rust-owner.ts) builds a disposable Next admin, creates the owner, signs in, verifies session revocation, recovers the account and signs in again. It then checks [roles and Connections](BACKEND_GO_PERMISSIONS.md) in separate owner and staff sessions. It removes its temporary database and workspace. Use the following steps to run your own copy.

## Create a fresh managed example

Use a **new** workspace and an empty database reserved for this exercise. The bearer-only Orders schema lacks the account and session tables. These commands align the starter's resource declarations and API client with the Go binary.

```sh
shop="$work/shop"
managed="$shop/apps/api"
node "$cli" backend workspace create "$shop" --database postgres --apps admin
```

Continue only after successful creation. The following block replaces the starter Orders declaration in the disposable workspace. The TypeScript declaration allows CLI inspection. Go implements the cancellation action. Keep the generated API app stopped.

```sh
for resource in orders items; do
  mkdir -p "$managed/src/features/$resource"
  cp "$api/src/features/$resource/$resource.resource.ts" "$managed/src/features/$resource/"
done
cancel="$managed/src/features/orders/operations/cancel"
mkdir -p "$cancel"
printf '%s\n' 'export declare function cancel(): never;' > "$cancel/cancel.action.ts"
node --input-type=module - "$api" "$managed" "$repo" <<'JS'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
const [, , source, target, repo] = process.argv
const manifest = 'srijika.bindings.json'
const { routes } = JSON.parse(await readFile(join(source, manifest), 'utf8'))
await writeFile(join(target, manifest), JSON.stringify({ version: 1, routes }), { flag: 'wx' })
const file = join(target, 'package.json')
const pkg = JSON.parse(await readFile(file, 'utf8'))
pkg.devDependencies['@srijika/cli'] = 'link:' + join(repo, 'packages/cli')
await writeFile(file, JSON.stringify(pkg))
JS
node "$cli" backend export "$managed" --json > "$shop/export.json"
node --input-type=module - "$shop" <<'JS'
import { copyFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
const shop = process.argv[2]
const { directory, files } = JSON.parse(await readFile(join(shop, 'export.json'), 'utf8'))
for (const file of files)
  await copyFile(join(shop, 'apps/api', directory, file), join(shop, 'packages/api-client', file))
JS
(cd "$shop" && pnpm --filter admin... install --ignore-scripts && pnpm --filter admin build)
```

## Prepare PostgreSQL and start the servers

Plan from `$managed`, which includes the built-in account resources. The Go binary uses the database and its own compiled operations. The `--managed` directory locates the installation proof.

```sh
node "$cli" backend migrate plan "$managed" --dry-run
```

Review the SQL. Supply `MIGRATION_DATABASE_URL` only to the migration job. Write the files and inspect the pending SQL.

```sh
node "$cli" backend migrate plan "$managed"
node "$cli" backend migrate inspect "$managed"
```

If inspection reports a review ID, [review the batch](BACKEND_POSTGRES.md#review-and-deploy-a-pending-batch) before applying it. For the reviewed, fresh schema, apply once and confirm that no migrations remain pending.

```sh
node "$cli" backend migrate apply "$managed"
node "$cli" backend migrate inspect "$managed"
unset MIGRATION_DATABASE_URL
```

As the migration owner, grant access to the [restricted runtime login](BACKEND_GO_POSTGRES.md#connect-and-size-the-pool). Replace `shop_app` with its role name.

```sql
GRANT USAGE ON SCHEMA srijika_data, srijika_meta TO shop_app;
GRANT SELECT ON srijika_meta.migrations TO shop_app;
GRANT SELECT ON ALL TABLES IN SCHEMA srijika_data TO shop_app;
GRANT INSERT, UPDATE ON srijika_data.accounts, srijika_data.departments,
  srijika_data.roles, srijika_data.orders TO shop_app;
GRANT INSERT, DELETE ON srijika_data.sessions, srijika_data.permissions,
  srijika_data.memberships TO shop_app;
GRANT INSERT ON srijika_data.activity TO shop_app;
GRANT INSERT, UPDATE, DELETE ON srijika_data.recoverykeys, srijika_data.items TO shop_app;
```

Export `DATABASE_URL` for that login on the same database. Use the printed workspace path for the second terminal.

```sh
node "$cli" backend migrate verify "$managed"
chmod 700 "$managed/.srijika"
printf '%s\n' "$shop"
"$bin" --port 3000 --managed "$managed"
```

In another terminal, change to the printed workspace directory. Start only the admin there. Keep database credentials on the API process.

```sh
API_ORIGIN=http://127.0.0.1:3000 SRIJIKA_ADMIN_HOST=127.0.0.1:3001 \
pnpm --filter admin start --hostname 127.0.0.1 --port 3001
```

## Claim the installation

1. Open `http://127.0.0.1:3001/admin`. Read `apps/api/.srijika/owner-setup.txt` privately on the API host. Never include installation codes, passwords, cookies or recovery codes in logs, screenshots or source control.
2. Enter the installation code. Choose a username starting with a letter and a password of 12 to 256 characters. Select **Create owner**. Save the recovery code in a password manager. It is shown once.
3. Select **Continue to sign in**, use the new credentials and check **Resources**. Sign out and verify the sign-in screen returns.
4. Use **Forgot password?** to test recovery. Save the replacement recovery code. The previous code and sessions stop working. For a lost password and recovery code, follow [operator recovery](BACKEND_ADMIN.md#recover-access).

Use one Unix instance for initial setup. Keep the writable `.srijika` directory private to the API user with mode 0700 and the proof file at 0600. The database serializes setup across runtimes. The winning transaction creates the owner and the global department. The host clears the [proof file](../packages/go-identity/read.go) after commit. Any existing account closes setup, including a disabled account.

## Choose a provider or run headless

| API mode                                       | Access                                                                                                                                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--port 3000 --managed "$managed"`             | Built-in sign-in and setup. Owner sessions can use the example API. Staff accounts need role grants for data and panel access.                                                  |
| `SRIJIKA_ADMIN_ENABLED=false` with `--managed` | Hide the admin and prevent first-owner setup. Existing accounts can still sign in through the API. Leave the Next panel stopped or disable it separately with the same setting. |
| Omit `--managed`                               | No local auth or admin endpoints. The example uses its [bearer provider](BACKEND_GO_OPERATIONS.md#set-access-for-both-transports). A session cookie alone grants no access.     |

To replace the bearer provider, implement `Identify(ctx context.Context, req operations.Request) (string, error)` in the [access package](../examples/go-postgres/src/shared/access/access.go) or update `targets.go.providers.authenticate` in the [binding map](../examples/go-postgres/srijika.bindings.json). Verify credentials in trusted code, return a principal understood by your [reader](../examples/go-postgres/src/shared/access/policy.go) and [editor](../examples/go-postgres/src/shared/access/editor.go) policies and reject invalid credentials. Regenerate the bindings if you change the mapping, then rebuild the service.

On a data request with an `Authorization` header, the [configured provider](../examples/go-postgres/cmd/orders/provider.go) decides access. An invalid bearer token cannot fall back to a valid session. Omit the header when using a managed cookie. Check data access separately from sign-in before a rollout. The [admin capabilities endpoint](../examples/go-postgres/cmd/orders/admin.go) requires an owner session or a managed member with panel access. See [Go API permissions](BACKEND_GO_PERMISSIONS.md) to grant staff access, enable Connections or integrate a custom authorization provider.

## Sessions and recovery

Use the [auth endpoints](../packages/go-identity/auth.go) under `/api/_modules/auth/`. Send JSON objects with `Content-Type: application/json` on writes. Serve public traffic over HTTPS and rate-limit setup, sign-in and recovery. If the public origin differs from the loopback listener, set `SRIJIKA_ORIGIN` on the API to the exact trusted origin. A mismatched Origin on an identity write returns 403.

| Route            | Purpose                                                                                                        |
| ---------------- | -------------------------------------------------------------------------------------------------------------- |
| `GET status`     | Report whether first-owner setup is needed.                                                                    |
| `POST bootstrap` | Claim the installation with `setup`, `username` and `password`. Store the returned recovery code privately.    |
| `POST sign-in`   | Send `username` and `password` to start a session.                                                             |
| `GET me`         | Return the active identity or 401.                                                                             |
| `POST sign-out`  | Send `{}` to revoke the current session.                                                                       |
| `POST recover`   | Send `username`, `recovery` and the new `password`. Save the replacement recovery code.                        |
| `POST reset`     | An authenticated owner sets a new `password` for a `username`. Existing sessions for that account are revoked. |

The API issues an eight-hour `sj_session` cookie with `HttpOnly`, `SameSite=Strict` and `Secure`. The generated Next app uses its own `srijika-admin-user` cookie scoped to `/admin`. Use `SRIJIKA_LOCAL_HTTP=1` only for an isolated local API test that needs an insecure cookie. Leave it unset for the browser check and for public traffic.

For a trusted direct client, start `"$bin" --direct --managed "$managed"`. Send one JSON request per line. Header names are case-insensitive. Include each header once. Duplicate names return 400, even if the casing differs. A cookie with a foreign `Origin` cannot authorize a write. Omit `Authorization` when looking up a local session. Sign-in and sign-out return `headers["set-cookie"]`. On subsequent requests pass only the cookie name and value in the `cookie` header. Protect both streams from logging.

## Switch an existing installation

Check the [three-target compatibility table and rollback steps](BACKEND_GO_ROLLOUT.md) before moving an existing workspace to Go.

1. Back up the installation and rehearse on a copy. Keep the existing managed workspace, approved [migration history](BACKEND_POSTGRES.md), client, resources and authentication tables. Build the Go service against matching declarations and bindings. Verify the schema with the restricted runtime role. Keep the same trusted public host and admin path.
2. Start one managed Go instance on the same test database as the previous host. With admin enabled, expect `GET /api/_modules/auth/status` to report `data.setup: false`. If setup appears, stop. Verify the database, schema and account records before switching traffic. Never clear accounts to reopen setup.
3. Sign in through the previous host. Reuse that session with Go and confirm `GET me` returns the same user ID. Sign out through Go and check for 401 on the previous host. Repeat in reverse. Test a disabled account and confirm restricted operations stay denied.
4. If verification fails, drain the Go host and restore traffic to the compatible release. Preserve current passwords, recovery records, sessions and activity. Restoring an older session table can revive revoked credentials.

The [Go password verifier](../packages/go-identity/password.go) reads the existing scrypt format. The runtimes also share the session digests, expiration values and recovery records. No password export or second owner is needed.

The [compatibility suite](../packages/developer-engine/test/backend-go-identity.test.ts) compares Go, TypeScript and Rust against a disposable PostgreSQL cluster. It also needs the [pinned Rust toolchain and OpenSSL build dependencies](BACKEND_RUST_IDENTITY.md#verify-the-workflow-on-a-fresh-database). Run it at the repository root.

```sh
SRIJIKA_TEST_GO=1 SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)" \
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts \
  test/backend-go-identity.test.ts
```

Confirm the database test ran. Check concurrent setup, session expiry and revocation, recovery, password changes, disabled accounts and behavior without managed login.
