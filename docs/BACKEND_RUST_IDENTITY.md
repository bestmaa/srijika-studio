# Set up a Rust owner in the browser

The [Rust application](../examples/rust-postgres/src/main.rs) can use the generated Next admin and the existing PostgreSQL accounts, sessions and recovery keys. Managed login is opt-in. A fresh installation opens **Create your first owner** at `/admin`. Choose the credentials there. There is no default password.

To serve the panel on the Rust API port, use the [static admin guide](BACKEND_STATIC_ADMIN.md). It uses the same built-in accounts.

## Verify the workflow on a fresh database

Start in a [source checkout](DEVELOPMENT.md) on Linux or WSL as a non-root user. Install workspace dependencies, the pinned Rust toolchain, OpenSSL development files, PostgreSQL server tools and Playwright Chromium. The tests use temporary clusters and synthetic credentials.

```sh
pnpm cli:build
export SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)"
build="$(mktemp -d)"
SRIJIKA_TEST_RUST=1 CARGO_TARGET_DIR="$build" \
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts \
  test/backend-rust-identity.test.ts
bin="$build/release/srijika-orders"
node tests/e2e/rust-owner.ts "$bin"
```

Check that the [identity test](../packages/developer-engine/test/backend-rust-identity.test.ts) ran. It exercises concurrent setup, shared TypeScript and Rust sessions, password changes, disabled accounts, expiry, audit records and a provider without local login. The [browser check](../tests/e2e/rust-owner.ts) installs and builds a temporary Next admin, opens setup in Chromium, signs in, checks sign-out revocation, uses the recovery form and verifies [role changes](BACKEND_RUST_PERMISSIONS.md) in separate owner and staff sessions. It removes the temporary workspace and database. Keep the binary for the next steps.

## Connect a managed workspace

Use a PostgreSQL workspace with built-in accounts. To prepare an isolated example, run the following from the repository root. For an existing installation, set `shop` to its workspace root and skip creation.

```sh
cli="$PWD/packages/cli/dist/cli.mjs"
shop="$build/shop"
node "$cli" backend workspace create "$shop" --database postgres --apps admin
```

For this **fresh example only**, align the admin client and database with the Rust binary before creating migrations. Run from the checkout root. These commands replace the starter Orders declaration in the disposable workspace. For an existing installation, review the differences and merge your own resources, bindings and client changes separately.

```sh
managed="$shop/apps/api"
source="examples/rust-postgres"
for resource in orders items; do
  mkdir -p "$managed/src/features/$resource"
  cp "$source/src/features/$resource/$resource.resource.ts" "$managed/src/features/$resource/"
done
cancel="$managed/src/features/orders/operations/cancel"
mkdir -p "$cancel"
printf '%s\n' 'export declare function cancel(): never;' > "$cancel/cancel.action.ts"
node --input-type=module - "$source" "$managed" <<'JS'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
const [, , source, api] = process.argv
const file = 'srijika.bindings.json'
const { routes } = JSON.parse(await readFile(join(source, file), 'utf8'))
await writeFile(join(api, file), JSON.stringify({ version: 1, routes }), { flag: 'wx' })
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
```

The temporary TypeScript declaration is for CLI inspection only. Rust implements cancellation. Run the Rust host for this exercise. A TypeScript deployment needs its own action implementation and runtime bindings. The `--managed` directory locates the installation proof. It does not rebuild the binary. Recheck the [published contract](BACKEND_PUBLIC_API.md) after changing the declarations.

1. Use `$managed` for the [migration review](BACKEND_POSTGRES.md#review-and-deploy-a-pending-batch). On an empty project, run `node "$cli" backend migrate plan "$managed" --dry-run`, review the SQL and repeat without `--dry-run` to create the files. Inspect and apply them using the migration login.
2. Grant the [application role](BACKEND_DATABASE_SETUP.md#use-separate-postgresql-roles) access to the managed tables. Run the following with only the runtime `DATABASE_URL`. The binary never applies migrations.

```sh
managed="$shop/apps/api"
node "$cli" backend migrate verify "$managed"
"$bin" --port 3000 --managed "$managed"
```

3. In another terminal at the workspace root, build and start the admin. Keep database credentials on the API process. The Rust host listens on loopback. Node.js runs the separate Next frontend.

```sh
pnpm --filter admin... install --ignore-scripts
pnpm --filter admin build
API_ORIGIN=http://127.0.0.1:3000 SRIJIKA_ADMIN_HOST=127.0.0.1:3001 \
pnpm --filter admin start --hostname 127.0.0.1 --port 3001
```

## Claim the installation

1. Open `http://127.0.0.1:3001/admin`. On an empty database the API creates `apps/api/.srijika/owner-setup.txt`. Read it privately on the API host. Keep it out of logs, source control, screenshots and web roots.
2. Enter the installation code, a username beginning with a letter, and a password of 12 to 256 characters. Select **Create owner**. Save the one-time recovery code in a password manager.
3. Select **Continue to sign in**. Use the new account. Open Orders and Items, then use [Team access](BACKEND_RUST_PERMISSIONS.md) to assign roles, grant API routes and control access to Connections.

Use one Unix host during initial setup. Its service account must own the writable `.srijika` directory and the private proof file. Keep the directory at mode 0700 and the file at 0600. The [proof reader](../crates/backend-identity/src/installation/unix/file/proof.rs) rejects links and files readable by other accounts. The database serializes setup. Only the first successful request creates the owner and global department. The API clears the file after commit. Any existing account closes setup, even if all accounts are disabled.

## Choose the identity provider

| Mode                                            | Behavior                                                                                                                                                               |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--port 3000 --managed "$managed"`              | Enable local identity routes. Application operations use the configured provider for requests with an `Authorization` header.                                          |
| Managed with `SRIJIKA_ADMIN_ENABLED=false`      | Disable the admin and first-owner setup. Existing accounts can still use the sign-in API. Disable the Next panel separately with the same setting or leave it stopped. |
| `--port 3000` or `--direct` without `--managed` | Local auth endpoints are absent. The sample uses its bearer provider. A managed cookie alone grants no access.                                                         |

For an external provider, replace [`identify`](../examples/rust-postgres/src/shared/access/mod.rs) or update its [binding](../examples/rust-postgres/srijika.bindings.json) and regenerate. Verify credentials in trusted code. Return an actor recognized by your own policies, and reject invalid credentials. The [provider](../examples/rust-postgres/src/app/provider.rs) uses a managed cookie for application operations when local identity is enabled, the request omits `Authorization` and the configured provider returns `Value::Null`. Omit `--managed` to keep login entirely external.

## Sessions and recovery

Under `/api/_modules/auth/`, use `GET status` for setup state, `POST sign-in` with a JSON username and password, `GET me` for the signed-in user and `POST sign-out` with an empty JSON object to revoke the session.

For trusted direct callers, start `"$bin" --direct --managed "$managed"`. Send one JSON request per line. Direct requests match header names case-insensitively and reject duplicate names with HTTP status 400. An invalid `Authorization` value cannot fall back to a session cookie for application operations. On identity writes, include `"headers":{"content-type":"application/json"}` and a JSON object in `body`. Successful sign-in and sign-out replies include `headers["set-cookie"]`. Keep only the cookie name and value for the lowercase `cookie` request header on subsequent calls. Protect both streams from logging or capture.

The API issues an eight-hour `sj_session` cookie with `HttpOnly`, `Secure` and `SameSite=Strict`. Next uses its own `srijika-admin-user` cookie scoped to the panel. Serve public traffic over HTTPS. Keep `SRIJIKA_LOCAL_HTTP` unset. If the public origin differs from the internal listener, set `SRIJIKA_ORIGIN` on the API to the exact trusted origin. A mismatched browser origin on an identity write returns 403.

Use **Forgot password?** with the saved recovery code and save the new code after resetting. The old code and previous sessions stop working. An authenticated owner can reset an account through `POST reset` with the username and new password. If the last active owner loses both credentials, follow [operator recovery](BACKEND_ADMIN.md#recover-access) in the managed API directory. Never reopen setup by deleting accounts.

## Switch back to TypeScript

Use the [release rehearsal](BACKEND_RUST_ROLLOUT.md#rehearse-recovery-and-switch-back) to verify the complete managed history and check in-flight writes on a restored copy.

Keep a tested backup and the previous release. Before switching traffic, verify both deployments against the same database and [migration history](BACKEND_POSTGRES.md). The managed runtimes share the password verifier, session digest, expiry and recovery records. Keep cookie names, public host and admin mount stable. Test a session issued by each runtime on the other, revoke it and confirm `GET me` returns 401 on both.

If rollback is needed, drain Rust requests, verify the previous TypeScript release and direct traffic back to it. Preserve the current account and activity tables. Restoring old session data can revive revoked credentials. If the schema changed, follow the [database recovery procedure](BACKEND_POSTGRES.md#recover-or-roll-back).
