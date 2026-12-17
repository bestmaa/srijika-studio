# Go Orders with PostgreSQL

Follow [Run Go Orders on PostgreSQL](../../docs/BACKEND_GO_OPERATIONS.md) to generate typed bindings and build the example with Go 1.25 or newer. Start with the [disposable database test](../../docs/BACKEND_GO_OPERATIONS.md#run-the-integration-test) to exercise both loopback HTTP and direct calls.

| Change                             | Edit                                                                                               |
| ---------------------------------- | -------------------------------------------------------------------------------------------------- |
| Enable operations or define fields | [Orders](src/features/orders/orders.resource.ts) and [Items](src/features/items/items.resource.ts) |
| Register an action or a second URL | [Go bindings](srijika.bindings.json)                                                               |
| Recognize a caller or limit access | [Identity](src/shared/access/access.go) and [policies](src/shared/access/policy.go)                |
| Change the transactional update    | [Cancel](src/features/orders/operations/cancel/cancel.go)                                          |
| Reuse the shipping calculation     | [Quote](src/shared/shipping/quote.go)                                                              |

Start the [host](cmd/orders/run.go) with `--port 0` for loopback HTTP or `--direct` for one JSON request per line. Both use the same dispatcher, policy and PostgreSQL tables. Keep the generated module under `.srijika/generated/backend/go-postgres/` private.

To use a managed account, [set up the first owner](../../docs/BACKEND_GO_IDENTITY.md) in a PostgreSQL workspace with built-in accounts. Add `--managed` with the workspace API directory to the command. Without it, the host exposes only the bearer example.

The bearer credentials and note filter demonstrate access control on test data. Replace them with your own identity and authorization rules before deployment.
