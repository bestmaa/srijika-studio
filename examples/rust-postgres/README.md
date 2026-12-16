# Orders with Rust and PostgreSQL

Follow [Run Rust Orders on PostgreSQL](../../docs/BACKEND_RUST_OPERATIONS.md) to generate the typed bindings, review migrations and start the application. The executable supports a loopback HTTP server and a direct JSON interface. Both call the same service with the same access checks.

- [Resource declarations](src/features/orders/orders.resource.ts) select operations and define the typed cancellation input.
- [Access rules](src/shared/access/mod.rs) demonstrate reader, editor and restricted access. Replace the example tokens and row filter before deployment.
- [Cancel](src/features/orders/operations/cancel/mod.rs) receives a locked row and the active transaction. Its private shipping calculation uses the reference test rate.
- [Items](src/features/items/items.resource.ts) enables all five CRUD operations, including delete.

The sources in this folder are handwritten. The local generation step writes a private, ignored directory under `.srijika/generated/backend/rust-postgres`. Run it before building the example.

[Rehearse a release and rollback](../../docs/BACKEND_RUST_ROLLOUT.md) before switching traffic. This candidate includes a Linux container recipe, a migration history check and a readiness probe.
