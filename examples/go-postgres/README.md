# Go Orders with PostgreSQL

Follow [Run Go Orders on PostgreSQL](../../docs/BACKEND_GO_OPERATIONS.md) to generate typed bindings and build the example with Go 1.25 or newer. Start with the [disposable database test](../../docs/BACKEND_GO_OPERATIONS.md#run-the-integration-test) to exercise both loopback HTTP and direct calls.

To deploy a static executable, check readiness or roll back to Hono or Rust, follow the [Go rollout guide](../../docs/BACKEND_GO_ROLLOUT.md).

| Change                                          | Edit                                                                                                                     |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Enable operations or define fields              | [Orders](src/features/orders/orders.resource.ts) and [Items](src/features/items/items.resource.ts)                       |
| Register an action or a second URL              | [Go bindings](srijika.bindings.json)                                                                                     |
| Recognize a caller or limit access              | [Identity](src/shared/access/access.go), [reader](src/shared/access/policy.go) and [editor](src/shared/access/editor.go) |
| Limit a staff member to selected rows or fields | [Staff policy](src/shared/access/staff.go)                                                                               |
| Change the transactional update                 | [Cancel](src/features/orders/operations/cancel/cancel.go)                                                                |
| Reuse the shipping calculation                  | [Quote](src/shared/shipping/quote.go)                                                                                    |

Start the [host](cmd/orders/run.go) with `--port 0` for loopback HTTP or `--direct` for one JSON request per line. Both use the same dispatcher, policy and PostgreSQL tables. Keep the generated module under `.srijika/generated/backend/go-postgres/` private.

To use a managed account, [set up the first owner](../../docs/BACKEND_GO_IDENTITY.md) in a PostgreSQL workspace with built-in accounts. Add `--managed` with the workspace API directory to the command. Without it, the host exposes only the bearer example.

With managed login enabled, [grant API routes, panel access and Connections](../../docs/BACKEND_GO_PERMISSIONS.md) from **Team access**. The [custom provider example](../../docs/BACKEND_GO_PERMISSIONS.md#use-a-custom-authorization-provider) shows how to authorize a separate API client.

The bearer credentials and note filter demonstrate access control on test data. Replace them with your own identity and authorization rules before deployment.
