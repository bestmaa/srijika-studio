# Python modules and providers

The source CLI installs editable operations into an existing managed or hybrid Python API. The operations run in your own authenticated host. They have no public routes or UI of their own. Use Python 3.11 or later. No additional Python libraries are needed for SQLite.

## Choose a module

Inspect `srijika add --list --json`. Each `targets.python` entry lists its `kind`, `requires`, `optional` and `ui`. All eight modules require built-in identity. The first three reuse the generated identity and roles implementation. The other five add private code under `src/shared/modules/`.

| Name            | Operation or binding                    | Additional provider                   | Access                                                |
| --------------- | --------------------------------------- | ------------------------------------- | ----------------------------------------------------- |
| `auth`          | Accounts and sessions                   | —                                     | Built-in authentication                               |
| `roles`         | Roles and departments                   | —                                     | Owner manages the team                                |
| `audit`         | Activity history                        | —                                     | Owner                                                 |
| `settings`      | `read`, `save`                          | Optional `cache`                      | Owner                                                 |
| `file-upload`   | `file_upload.upload` and `metadata`     | Required `files`                      | `files.write` or `files.read`                         |
| `notifications` | `enqueue`, `publish`, `deliver`         | Required `delivery`, optional `queue` | `notifications.send` or `notifications.deliver`       |
| `inventory`     | `balance`, `move` in signed base units  | —                                     | `inventory.read` or `inventory.write` at the location |
| `reporting`     | `post`, `total` in minor currency units | —                                     | `reports.write` or `reports.read` in the department   |

The host must call `with_identity` and `Roles` in `src/main.py` or `src/app.py`. The installer checks those names and imports without executing code. Use `auth: "builtin"` and a matching `srijika.database.json`. A headless host can keep the admin disabled. Architecture-only projects, custom authentication and `add --ui` cannot use these templates.

## Preview and install

Run from a [source checkout](DEVELOPMENT.md) in Bash. This example combines the [Orders operations](BACKEND_PYTHON_OPERATIONS.md) and a [headless host with example providers](../examples/python-modules/). The host replaces only the disposable copy's entry point. Keep demo credentials and in-memory providers off public services.

```sh
set -eu
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
api="$work/api"
cp -R examples/python-operations "$api"
cp -R examples/python-modules/. "$api/"
node "$cli" backend init "$api" --database sqlite
node "$cli" add settings --project "$api" --dry-run --json > "$work/settings.json"
cat "$work/settings.json"
```

Inspect `files`, `bindings` and `migration.script`. A fresh API gets shared private identity table declarations. A complete, matching identity schema is reused. Partial schemas and missing required providers block installation. Shared `.resource.ts` files describe tables. Python owns the application logic.

Apply the reviewed plan, then inspect the database and generation plans.

```sh
id() { node -p 'require(process.argv[1]).planId' "$1"; }
node "$cli" add settings --project "$api" --plan-id "$(id "$work/settings.json")"
node "$cli" backend migrate plan "$api" --target python --dry-run
node "$cli" backend generate "$api" --generator python --json > "$work/generation.json"
cat "$work/generation.json"
```

After review, write the migration, apply it to the disposable database and refresh the service.

```sh
node "$cli" backend migrate plan "$api" --target python
node "$cli" backend migrate apply "$api"
node "$cli" backend generate "$api" --generator python --apply "$(id "$work/generation.json")"
node "$cli" backend check "$api" --target python --architecture-only
```

Repeat the preview with another name to install its dependencies or upgrade an installed module. The plan covers existing modules together. An unchanged template preserves local edits. If both the template and its installed copy changed, merge deliberately from version control and preview again. A conflict blocks the entire write. Keep `srijika.modules.json` with the application. Review database changes separately using the [migration guide](BACKEND_POSTGRES.md).

## Use an authenticated transaction

Put `$api/src` and `$api/.srijika/generated/backend/python` on the Python import path. Create one service using the database repository. After installation you can limit the role editor to the selected grants with `Roles(service, permissions=PERMISSIONS)`. Supply that same instance to `with_identity(..., access=roles)`. Call your private operation with the current session's verified `User`, including its server-side owner flag. Never derive that object from request JSON.

```python
from srijika_service.identity import Transaction, User
from srijika_service.roles import Roles
from shared.modules import Access, providers, settings

cache = providers.cache()

def theme(tx: Transaction, roles: Roles, user: User | None) -> str:
    return settings.read(Access(tx, roles, user), cache)["theme"]
```

The host can pass an active identity transaction or open one with `with database.identity_transaction() as tx:`. Complete the operation inside that block. Let exceptions roll back. Avoid nesting transactions. Every operation checks the current active account and grants. Omitting `cache` keeps the same checks. The settings cache validates the live row revision, owner and signed response on every read. It falls back to current rows on errors. Cached content is plaintext.

## Supply another library

Use a named, synchronous, zero-argument factory in `src/shared/<name>.py` or `src/shared/<name>/__init__.py`. Register the API-relative file and symbol in `srijika.module-providers.json`. Only bindings used by installed modules enter `shared.modules.providers`. The file store entry looks like this.

```json
{ "version": 1, "files": { "file": "src/shared/blobs.py", "symbol": "make_store" } }
```

Replace [the sample factories](../examples/python-modules/src/shared/) with wrappers around your own clients. Check their return types against the installed protocols. The preview validates the symbol and hashes its source. It cannot test credentials or connectivity.

- `file_upload.Storage` implements `create(key, data)` and idempotent `delete(key)`. Use private, create-only objects. Uploads accept up to 524288 bytes of UTF-8 text or PNG-signature data. The returned metadata omits the object key. Keep one `file_upload.Pending()` per transaction. Call `pending.discard(store)` only after confirmed rollback. Reconcile unknown outcomes against committed rows before deleting.
- `notifications.Delivery.send(recipient, message, identifier)` must deduplicate by notice ID. Enqueue inside the business transaction. After commit, call `notifications.publish(database, roles, user, queue)` to send up to 100 pending identifiers to `Queue.enqueue(identifier)`. Deliver using a fresh transaction. A worker can also call `deliver` directly with a committed ID. Retry `queued` results. Three delivery failures mark a notice `failed`.
- `settings.Cache.read(key)` returns a string or `None`. `write(key, value, ttl_ms)` stores it for up to five seconds. Use bounded calls and a trusted cache.

For a third-party module, add a separate package under `src/shared/`. Define a typed protocol and inject your factory through host code. Declare private tables with ordinary resources. Check `Access.check(code, department)` against the active user and include your module's named grants alongside `PERMISSIONS` when constructing `Roles`. Keep your package outside the installer-managed directory. The CLI accepts only catalog names.

## Run the checks

```sh
SRIJIKA_TEST_PYTHON=python3 pnpm --filter @srijika/developer-engine exec vitest run \
  --config vitest.config.ts test/backend-modules-python.test.ts test/backend-modules-python-runtime.test.ts
```

The tests cover all eight install and upgrade paths, missing providers, static types, live permission revocation, alternative providers, disabled caching and rollback on SQLite.
