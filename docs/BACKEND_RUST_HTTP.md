# Connect a Rust HTTP router

The [Rust HTTP starter](../examples/rust-http/README.md) serves one [generated service](BACKEND_RUST_SERVICE.md) through Axum or Hyper on Tokio. The feature code has no HTTP framework types. The [host manifest](../examples/rust-http/Cargo.toml) enables the optional `axum` feature by default. Build the Hyper binary with `--no-default-features` to leave Axum out. Neither executable needs Node.js at runtime.

For persistent Orders over HTTP and direct calls, follow the [Rust PostgreSQL walkthrough](BACKEND_RUST_OPERATIONS.md).

## Replace the router

1. Generate the package from the original declarations and [named bindings](BACKEND_BINDINGS.md). Keep the host beside the generated service's API project. Add your transport dependencies to the host's own Cargo manifest.
2. For a router like [Axum](../examples/rust-http/src/routes.rs), register each enabled method and path in `srijika_service::ROUTES` once. Translate `:id` to the router's parameter syntax. A minimal host like [Hyper](../examples/rust-http/src/hyper.rs) can forward every request directly to the boundary and let the service match the route.
3. Send the HTTP method, path, query, headers and body through the shared [`Boundary::handle`](../examples/rust-http/src/boundary.rs). This layer enforces a 1 MiB body limit, lowercases header names, joins repeated `Cookie` values with `;` and a space, and rejects duplicate authorization headers.
4. Keep the same call to `Service::dispatch_while`. It authenticates the caller, checks the operation policy, validates input and projects the public fields. Return the reply's status and JSON envelope. Send an empty body for a 204 response. Keep internal errors and private row fields out of public responses.

Send JSON with `Content-Type: application/json` for POST and PATCH. Omit the body on GET and DELETE. Expect 400 for malformed JSON, 413 above the body limit and 415 for an unsupported media type.

The [Orders access module](../examples/rust-orders/src/shared/access/mod.rs) recognizes only `Bearer demo`. Passing cookies through to the callback lets a custom provider inspect them. The starter provides no browser session management. Use a real authentication provider and persistent repository before serving real users.

## Bound work on Tokio

The defaults are `--port 3000 --concurrency 32 --deadline-ms 5000`. The [walkthrough](../examples/rust-http/README.md#prepare-the-service) selects an available port, two permits and a one-second deadline. If no request permit is available, the host responds with 503. The boundary returns 504 when a request times out while reading the body, waiting for the service or running an operation.

The starter serializes access to the in-memory service with a mutex. It moves synchronous dispatch to `tokio::task::spawn_blocking` so Tokio can continue scheduling other requests. Increasing the permit count allows more simultaneous requests to enter the boundary while dispatch remains serialized.

For CPU-heavy operations, acquire a permit before scheduling the task and move the permit into the blocking closure. Hold it until that work actually exits. Otherwise a burst of timed-out requests could leave unbounded computations running. Use a dedicated bounded worker pool for sustained CPU work, and check cancellation between chunks.

An expired deadline can end the HTTP wait while blocking work continues. The dispatcher checks for cancellation on entry, inside the transaction before running the operation and again before commit. The in-memory store discards pending changes if it observes cancellation. A timeout cannot undo a completed commit or an external payment. Use idempotent external calls and verify the outcome before retrying.

On SIGINT or SIGTERM, the host stops accepting new work and allows the configured deadline plus one second for draining. Allow enough time for blocking workers to finish before forcing termination. Stopping the process discards its in-memory data.

## Verify both hosts

Run the [HTTP integration test](../packages/developer-engine/test/backend-rust-http.test.ts) from a repository checkout with the Rust toolchain available.

```sh
SRIJIKA_TEST_RUST=1 pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/backend-rust-http.test.ts
```

The [Rust architecture checker](BACKEND_RUST_ARCHITECTURE.md) currently handles conventional Cargo targets inside a single workspace. This host package has two explicit binaries and links a generated crate outside its directory. The integration suite checks its 28-line source limit separately and builds both binaries with Cargo. It does not check the ownership graph for this host.

Use the same checks with a replacement router. Compare authorized and denied calls, malformed JSON, oversized bodies, simultaneous requests, expired deadlines and shutdown with work in flight.
