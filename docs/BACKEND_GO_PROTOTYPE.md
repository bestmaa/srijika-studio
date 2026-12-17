# Orders compatibility across Hono, Rust and Go

**Scope.** The [Go prototype](../examples/go-prototype/README.md) tests whether one unchanged [Orders declaration](../examples/rust-orders/src/features/orders/orders.resource.ts) can drive a validated create and a read in three runtimes. The shared version 1 [backend model](BACKEND_IR.md) covers these two operations. The experiment keeps the model format unchanged and leaves request cancellation to each transport.

## Compatibility results

The [integration test](../packages/developer-engine/test/backend-go-prototype.test.ts) checks that TypeScript and Rust produce identical serialized models and passes that model to Go. It uses one generated Fetch client with the Hono reference on PGlite, the [Rust service](BACKEND_RUST_SERVICE.md) over standard streams and the Go prototype over loopback HTTP. Rust and Go store orders in memory. The test compares [success](../examples/go-prototype/fixtures/success.json) and [error](../examples/go-prototype/fixtures/errors.json) fixtures. It verifies each generated ID before substituting a placeholder for comparison.

The comparison checks that the Hono and Rust declarations produce identical serialized models. Go loads the same JSON file without a conversion step. All three passed the four create-and-read cases and returned 400 for the nine invalid writes sent directly to each service. All three rejected unauthorized requests and returned 404 for the missing ID. The main observable difference was validation text. For a missing note, Hono named the required field while Rust and Go returned a generic invalid-input message.

| Decision                | Expected behavior                                                                                                                                                                                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Routes                  | `POST /api/orders` returns 201. `GET /api/orders/:id` returns 200 with the same `{ data }` envelope.                                                                                                                                                             |
| Optional values         | On create, missing or explicitly null optional fields read back as null. Preserve `false` and zero. Reject a missing or null `note`. Exclude `internal_note` from client input and output.                                                                       |
| Identifiers and numbers | Create a hyphenated UUID v4 and return the same ID on read. Preserve signed 32-bit integer limits.                                                                                                                                                               |
| Timestamps              | Accept an explicit offset and return UTC with three fractional digits.                                                                                                                                                                                           |
| Errors                  | Use HTTP status and `{ error: string }` for client handling. Denied access returns 403. An unknown valid UUID returns 404. Invalid input returns 400. Hono can name the field where the native examples give a generic message. Avoid branching on message text. |

## Reproduce the check

Run from a [source checkout](DEVELOPMENT.md) with the workspace dependencies, the pinned Rust toolchain and Go 1.22 or newer. The test builds both native executables. Use the [standalone Go walkthrough](../examples/go-prototype/README.md#build-and-start) to run the binary from an empty directory with an empty executable search path.

```sh
SRIJIKA_TEST_GO=1 pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/backend-go-prototype.test.ts
```

## What remains

Hono propagates an abort signal. Go checks the request context before mutating the store. A [repository test](../examples/go-prototype/cancel_test.go) verifies that a cancelled insert leaves the in-memory store unchanged. The Rust stream protocol has no per-request disconnect signal. The comparison does not establish equivalent rollback on disconnect. The Orders `cancel` business action is a separate operation and is outside the Go prototype.

This prototype remains a handwritten comparison of create and read. The [generated Go service](BACKEND_GO_SERVICE.md) adds typed rows, named authentication, policies, list queries, pagination, updates, deletion and cancellation. It uses an in-memory repository and standard streams. Test your own storage and transport before relying on durable writes or disconnect behavior.
