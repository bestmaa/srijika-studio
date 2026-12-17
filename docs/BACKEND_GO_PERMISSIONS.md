# Manage Go API permissions in Srijika Studio

Use **Team access** in the [managed Go Orders workspace](BACKEND_GO_IDENTITY.md) to give staff the API routes they need. The server checks the current role grants for both HTTP and [direct requests](BACKEND_GO_IDENTITY.md#sessions-and-recovery). The application policy can still deny a granted operation or limit the records and fields available.

## Give a member read access

Start with an owner in a disposable workspace. As the owner, create two orders with notes `Beta updated` and `Outside scope`.

1. Open **Team access → Roles & API access**. Choose **Create new role** and enter `Order desk`. Check **Open admin panel** and `GET /api/orders`. Select **Create role**.
2. Under **Members → Add member**, create `desk.staff` with a unique password of at least 12 characters. Choose the `global` department, check **Order desk** and select **Save roles**.
3. Sign in as `desk.staff` in a separate browser profile. Open Orders. The list is visible. Detail links, create controls and Team access are hidden.
4. As the owner, select **Order desk**, add `GET /api/orders/:id` and choose **Save permissions**. Confirm the change. Refresh the staff page and open an order.
5. Remove the detail grant and save again. The same staff session can still list orders, but the next detail request returns 403.

## Permission matrix

These grants apply to managed staff accounts with roles assigned in `global`. An owner manages accounts, roles, departments and **Security history**. The server rejects an attempt to suspend or demote the final active owner with 409.

| Goal                        | Grants                                                                   | Check                                                          |
| --------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------- |
| Use an API-only frontend    | `GET /api/orders`                                                        | Listing succeeds. Panel access is denied.                      |
| Open an empty panel         | `admin.access` alone                                                     | The panel opens without data access.                           |
| Browse and read orders      | `admin.access`, `GET /api/orders` and `GET /api/orders/:id`              | Orders appear with detail links.                               |
| Create or edit orders       | Add `POST /api/orders` or `PATCH /api/orders/:id` to the browsing grants | Only writable fields are editable.                             |
| Cancel from the detail page | Add `POST /api/orders/:id/cancel` to the browsing grants                 | Confirm the action with `{"grams":100}`.                       |
| Read a ticket URL           | `GET /api/tickets/:id` and `GET /api/orders/:id`                         | The alias requires both grants.                                |
| Open Connections            | `admin.access` and `admin.graph`                                         | The graph includes permitted resources, operations and fields. |

For an API-only member, omit **Open admin panel** and use [API sign-in](BACKEND_GO_IDENTITY.md#sessions-and-recovery) from the separate frontend. With the same session, expect `GET /api/orders` to return 200 and `GET /api/_admin/capabilities` to return 403. To disable the entire panel, set `SRIJIKA_ADMIN_ENABLED=false` on both processes. The managed identity and role APIs retain their own access checks. Omitting `--managed` disables local account and role routes.

## Check or revoke a grant

- A member can inspect their own assignments with `GET /api/_modules/roles/matrix`. An owner can add `?username=desk.staff` to inspect another member. To set up a department such as `Kitchen`, open **Team access → Departments**. An assignment there can scope module permissions to that department. It cannot grant the panel or generated resource routes. A module grant alone does not install its handler.
- Editing a role changes access for everyone assigned to it. To remove it from one member, select **Manage**, choose the department, clear the role and select **Save roles**. Check the member's other roles for overlapping grants.
- To revoke existing sessions, choose **Suspend account**. `GET /api/_modules/auth/me` now returns 401. Reactivation requires a new sign-in. Review **Security history** for the change.

## Register an alias

The [binding map](../examples/go-postgres/srijika.bindings.json) already includes this entry in the top-level `routes` array.

```json
{ "access": "managed", "method": "GET", "path": "/api/tickets/:id", "operation": "orders.read" }
```

Inspect the catalog from the repository root with the built CLI.

```sh
node packages/cli/dist/cli.mjs backend bindings examples/go-postgres --target go --json
```

To add a different URL, follow [managed route registration](BACKEND_BINDINGS.md). Keep the canonical method and identifier requirement. [Regenerate and rebuild](BACKEND_GO_OPERATIONS.md#generate-and-build), restart the host and filter **Roles & API access** by method or URL. Grant both templates. Removing the canonical grant blocks the alias even if its own box stays checked. The public client continues to use `/api/orders/:id`.

The role editor accepts registered route templates. A concrete order ID, a wildcard or a disabled operation such as `DELETE /api/orders/:id` is not a valid grant.

## Restrict records, fields and Connections

Create a second member named `limited.staff`. Grant panel access, **View Connections**, the Orders list, detail and PATCH routes. This account exercises the [sample policy](../examples/go-postgres/src/shared/access/staff.go).

- The list shows only `Beta updated` and the fields `id` and `note`. Opening the other order directly returns 404. The same restriction applies to the ticket URL when both grants are present.
- No edit form appears. PATCH with a new note returns 400 because the field is read-only. Even with route grants, this member cannot create or cancel orders or use Items.
- Open **Connections**. The [graph](../examples/go-postgres/cmd/orders/graph.go) uses the member's visible operations and fields. Expect `orders.note` and no `internal_note`, `status`, cancellation operation, Items or frontend screens.

Replace the demonstration username and note checks with trusted account and tenant data. In the [Go policy](../examples/go-postgres/src/shared/access/policy.go), use `call.Account` when present and return an `operations.Scope` with a `Filter` and explicit `Readable` and `Writable` fields. An empty slice permits no fields. A nil slice leaves the resource's own rules in effect.

## Use a custom authorization provider

For a separate API host, set `hooks.Resolve` on the generated bindings. The provider resolves the principal for each request and returns `Permit(method, template)`. The dispatcher checks the canonical route and, for an alias, the requested template before applying the existing operation policy.

The following host function accepts the [example reader credential](../examples/go-postgres/src/shared/access/access.go) and permits only order detail and its ticket alias. It leaves the existing row and field policy in place.

```go
package host

import (
    "context"

    operations "github.com/bestmaa/srijika-studio/packages/go-operations"
    "github.com/bestmaa/srijika-studio/packages/go-storage"
    "srijika.local/service"
)

func TicketReader(db storage.Database) (*service.Service, error) {
    hooks := service.Bindings()
    identify := hooks.Authenticate
    hooks.Resolve = func(ctx context.Context, req operations.Request) (operations.Actor, error) {
        principal, err := identify(ctx, req)
        if err != nil || principal != "reader" {
            return operations.Actor{}, operations.Denied()
        }
        permit := func(method, template string) bool {
            return method == "GET" &&
                (template == "/api/orders/:id" || template == "/api/tickets/:id")
        }
        return operations.Actor{Principal: principal, Permit: permit}, nil
    }
    return service.NewWithBindings(db, hooks)
}
```

In the [Go build workspace](BACKEND_GO_OPERATIONS.md#generate-and-build), save this as `$api/host/provider.go` in a new `host` directory. Compile the package with `(cd "$api" && GOWORK="$work/go.work" go test -mod=readonly ./host)`. Pass the returned service to the [HTTP adapter](BACKEND_GO_HTTP.md#mount-in-an-existing-server) or dispatch requests directly. For a known visible record, expect 200 on both detail paths and 403 on the list.

`Resolve` takes precedence over `Authenticate`. This example calls the saved authenticator explicitly. Replace it with your own verification and obtain current grants from a trusted service. Return a non-nil `Permit` and reject unknown callers. Only populate [`Actor.Account`](../packages/go-operations/actor.go) from verified server-side identity. If your host shows controls, pass the same resolved actor to `CapabilitiesFor` so the displayed operations reflect its grants. With `Authenticate` alone, bearer requests use the operation policies without a separate route predicate.

To retain built-in sessions, preserve the [managed provider](../examples/go-postgres/cmd/orders/provider.go) when adding a new authorization check. An explicit bearer token takes precedence over a cookie on data requests. A bearer credential cannot open the [admin](../examples/go-postgres/cmd/orders/admin.go). Account management uses the managed session and requires an active owner.

## Verify both transports

Use the prerequisites from the [cross-runtime compatibility checks](BACKEND_GO_IDENTITY.md#switch-an-existing-installation) and the binary from [Go Orders](BACKEND_GO_OPERATIONS.md#generate-and-build). Run from the repository root.

```sh
export SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)"
SRIJIKA_TEST_GO=1 pnpm --filter @srijika/developer-engine exec vitest run \
  --config vitest.config.ts test/backend-go-permissions.test.ts
node --experimental-strip-types tests/e2e/rust-owner.ts "$bin" --go
```

Confirm the [database test](../packages/developer-engine/test/backend-go-permissions.test.ts) ran. It exercises grants, revocation, disabled accounts and restrictions over HTTP and direct requests. The [browser test](../tests/e2e/rust-team.ts) checks the same workflow in separate owner and staff sessions.
