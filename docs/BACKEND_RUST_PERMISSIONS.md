# Manage Rust API permissions in Srijika Studio

The [Rust Orders host](../examples/rust-postgres) works with **Team access** in the generated Next admin. In managed mode, the owner can grant a role access to a registered method and URL without editing Rust. Both HTTP and [direct calls](BACKEND_RUST_IDENTITY.md#sessions-and-recovery) check permissions on the server.

When a resource, capability or graph request includes an `Authorization` header, the API provider takes precedence. An invalid token cannot fall back to the session cookie. A sample API token cannot open the admin, even with an owner cookie. The account and role endpoints require the managed session. For requests with cookies, a write from a different browser origin is rejected.

## Give a staff member access

Start with the [managed Orders workspace and first owner](BACKEND_RUST_IDENTITY.md#connect-a-managed-workspace). Create two orders as the owner. Set one note to `Beta updated` and the other to `Outside scope`.

1. Open **Team access → Roles & API access**. Choose **Create new role**, enter `Order desk` and check **Open admin panel** and `GET /api/orders`. Select **Create role**.
2. Under **Members → Add member**, enter a username and a unique password of at least 12 characters. Select **Create account**. Choose the `global` department, check **Order desk** and select **Save roles**.
3. Sign in as the member in a separate browser profile. The Orders list shows the rows the policy permits. Detail links, account management and the creation form are hidden.
4. As owner, add `GET /api/orders/:id` to **Order desk**, select **Save permissions** and confirm. Refresh the staff page and open an order. Remove the grant and try the detail request again in the same session. The next request returns 403.

Editing a role changes every assignment of that role. Check other assigned roles for overlapping grants. To remove one member's role, select **Manage** and clear that role for the selected department. **Suspend account** revokes existing sessions. Reactivation requires a new sign-in. Check **Security history** for account and permission changes.

## Permission matrix

These examples use a signed-in member and roles assigned in `global`. Combine the grants needed for a workflow. Each row assumes the application policy allows the operation.

| Goal                                                    | Required grants                                          | Result                                                                                                    |
| ------------------------------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Use a separate frontend                                 | `GET /api/orders` alone                                  | The account can list orders through the API. Admin entry is denied.                                       |
| Open the panel                                          | `admin.access`                                           | Shows only resources with permitted operations. This grant alone shows an empty directory.                |
| Browse and open orders                                  | `admin.access`, `GET /api/orders`, `GET /api/orders/:id` | List and detail are separate operations.                                                                  |
| Create or edit                                          | `POST /api/orders` or `PATCH /api/orders/:id`            | Add these to the browsing grants as needed. No edit form appears without writable fields.                 |
| Cancel an order                                         | `POST /api/orders/:id/cancel`                            | Add this to browsing grants for the detail form. The API action accepts `{"grams":100}`.                  |
| Read through the example alias                          | `GET /api/tickets/:id` **and** `GET /api/orders/:id`     | Removing either grant blocks the alias.                                                                   |
| See Connections                                         | `admin.access` and `admin.graph`                         | The graph shows permitted resources and fields. It omits frontend screens.                                |
| Manage accounts, roles, departments or security history | Active owner only                                        | Ownership is separate from a role. The API rejects suspending or demoting the last active owner with 409. |

A department assignment such as `Kitchen` appears in `GET /api/_modules/roles/matrix` for that member. It can scope module permissions. Panel and generated API access require `global`. The module permission list alone does not install module handlers. Only an owner can inspect another member's grants with `?username=desk.staff`.

For an API-only account, sign in through [the auth API](BACKEND_ADMIN.md#give-a-colleague-read-only-access). To disable the panel entirely, see [provider modes](BACKEND_RUST_IDENTITY.md#choose-the-identity-provider). Turning off the panel leaves the managed identity and role APIs available with their usual permission checks. Omitting `--managed` selects the example's separate bearer provider.

## Register a custom URL

The [Rust bindings](../examples/rust-postgres/srijika.bindings.json) already contain this top-level `routes` entry. To add another URL, add a distinct object to the existing array and keep the target registrations.

```json
{
  "routes": [
    { "access": "managed", "method": "GET", "path": "/api/tickets/:id", "operation": "orders.read" }
  ]
}
```

Check it from the checkout root.

```sh
node packages/cli/dist/cli.mjs backend bindings examples/rust-postgres --target rust --json
```

Confirm the method, owner and policy of each route. [Regenerate and rebuild the Rust host](BACKEND_RUST_OPERATIONS.md#generate-and-build), restart it and refresh the role editor. Filter by method or URL and grant both paths. Keep the canonical method and `:id` requirement. A role cannot register a new route, a single record ID or a disabled operation. Use [managed aliases](BACKEND_BINDINGS.md) for the Rust dispatcher. Keep external routes and their access checks in their own host. The public client uses the canonical URL.

## Limit records and fields

Create a second member named `limited.staff` and assign the browsing and PATCH grants. This sample member sees only orders whose note equals `Beta updated` and only their `id` and `note`. An out-of-scope detail returns 404. A PATCH attempting to change `note` returns 400 even with the route grant. The sample policy also denies this member access to Items, order creation and cancellation. The private `internal_note` stays out of all responses.

Replace the example predicate in the [staff policy](../examples/rust-postgres/src/shared/access/staff.rs) with a check on trusted identity and tenant data. Return a [scope](../crates/backend-operations/src/lib.rs) with a row filter and explicit readable and writable fields, or return `Error::denied()`. To use a different function, update the Rust policy symbol in `srijika.bindings.json`, regenerate and rebuild. Keep the [route checks](../examples/rust-postgres/src/app/provider.rs) and [policy](../examples/rust-postgres/src/shared/access/mod.rs) in the shared dispatcher so a second transport cannot skip them.

## Verify the result

Before shifting traffic, [compare the same staff and owner sessions on both hosts](BACKEND_RUST_ROLLOUT.md#repeat-the-release-checks).

Use the prerequisites and `build` directory from [the identity test](BACKEND_RUST_IDENTITY.md#verify-the-workflow-on-a-fresh-database). Run from the repository root.

```sh
SRIJIKA_TEST_RUST=1 SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)" CARGO_TARGET_DIR="$build" \
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts \
  test/backend-rust-permissions.test.ts
node tests/e2e/rust-owner.ts "$build/release/srijika-orders"
```

Check that the [permission test](../packages/developer-engine/test/backend-rust-permissions.test.ts) ran. It exercises HTTP and direct access against PostgreSQL. The [browser test](../tests/e2e/rust-team.ts) uses separate owner and staff sessions in Chromium to check role changes, field visibility, cancellation, account suspension and API-only access.
