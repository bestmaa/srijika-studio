# Generate a Rust service

Use `srijika backend generate [directory] --generator rust` with [CLI 0.12.0](BACKEND_PATHS.md#install-the-candidate) to produce a Cargo package with typed rows, inputs, operation dispatch and a small executable. The resource declaration and [Rust bindings](BACKEND_BINDINGS.md) are build inputs. The compiled service handles requests without Node.js or a JavaScript host.

Start with [Rust Orders](../examples/rust-orders/README.md). Its commands create a disposable copy, preview and apply a generation plan, build the package and run a smoke test. Use the repository's pinned Node.js, pnpm and Rust toolchains for this build. Cargo needs the locked crates from the registry or a local cache. Add `--offline` to the Cargo command when those crates are cached.

## Send a request

The example reads newline-delimited JSON from standard input and writes one `{ status, body }` reply per line to standard output. The request has `method`, `path` including any query string, optional `headers` and an optional JSON `body`. Keep each request within 1 MiB.

In the same shell as the example, start a fresh process with `"$bin"`. Paste this line and copy the returned `body.data.id`.

```text
{"method":"POST","path":"/api/orders","headers":{"authorization":"Bearer demo"},"body":{"note":"Lunch","placed":"2026-01-02T03:04:05.123Z"}}
```

Replace `ORDER_ID` with that UUID and send each line to the **same running process**. End input with Ctrl+D when finished.

```text
{"method":"PATCH","path":"/api/orders/ORDER_ID","headers":{"authorization":"Bearer demo"},"body":{"paid":true}}
{"method":"POST","path":"/api/orders/ORDER_ID/cancel","headers":{"authorization":"Bearer demo"},"body":{"reason":"Duplicate"}}
{"method":"GET","path":"/api/orders/ORDER_ID","headers":{"authorization":"Bearer demo"}}
{"method":"DELETE","path":"/api/orders/ORDER_ID","headers":{"authorization":"Bearer demo"}}
{"method":"GET","path":"/api/orders/ORDER_ID","headers":{"authorization":"Bearer demo"}}
```

Update, cancel and read return 200. The example cancellation changes the note to `Duplicate` and sets a private note. Verify that `paid` stays true and `internal_note` stays out of the response. Delete returns 204 with `body: null` in the transport envelope. Reading the deleted order returns 404.

## Find the generated code

The Rust output is under `.srijika/generated/backend/rust/` in the API directory. Keep the entire package private. It includes storage-only fields and references to handwritten implementations. Use [backend export](BACKEND_PUBLIC_API.md) with `--target rust` to share the public client.

| Path                           | Purpose                                                           |
| ------------------------------ | ----------------------------------------------------------------- |
| `Cargo.toml`, `Cargo.lock`     | Package definition and dependency versions for a locked build     |
| `src/lib.rs`                   | Connects named bindings to the service and exposes its interfaces |
| `src/main.rs`                  | Adapts standard input and output to requests and replies          |
| `src/models.rs`                | Typed rows, writable fields and action inputs                     |
| `src/dispatch.rs`              | Routes requests to authorized operations                          |
| `src/store.rs`, `src/query.rs` | Repository interface, in-memory storage and list queries          |
| `manifest.json`                | Generator ownership, hashes and source identifiers                |

## Implement an operation

1. In [orders.resource.ts](../examples/rust-orders/src/features/orders/orders.resource.ts), declare the action's input and policy. Here `cancel` requires a text `reason` and the `staff` policy. Creation requires `note`. The optional fields are `paid`, `amount` and `placed`.
2. In [srijika.bindings.json](../examples/rust-orders/srijika.bindings.json), map `orders.cancel` to a Rust file and symbol under `targets.rust.actions`. Map the authentication provider and policy separately. The example's [access module](../examples/rust-orders/src/shared/access/mod.rs) accepts a fixed demonstration credential and returns a staff actor.
3. Implement the [cancel function](../examples/rust-orders/src/features/orders/operations/cancel/mod.rs) in the operation's own directory. It receives a `&crate::Call`, the stored `crate::models::r_orders::Row` and a validated `crate::models::r_orders::Action_cancel`. Return `Result<Row, crate::Failure>`. The example assigns `input.f_reason` to `row.f_note` and sets `row.f_internal_note`. Return the updated row for persistence and public projection.

The generated fields use the `f_` prefix in Rust and their original names in JSON. Optional stored fields use `Option<T>`. For optional inputs, `models::Input` distinguishes `Missing`, `Null` and `Value(T)`. Omitting a field on update preserves the prior value. Use explicit null to clear a nullable field. Integers use `i32` and timestamp responses use UTC milliseconds.

To try a business rule in the disposable copy, add the following guard before assigning the note in `$api/src/features/orders/operations/cancel/mod.rs`. A blank reason now returns 400 and leaves the order unchanged.

```rust
if input.f_reason.trim().is_empty() {
    return Err(crate::Failure::invalid());
}
```

## Regenerate and deploy

Edit declarations and Rust functions in the original source tree. Repeat the preview with `--generator rust` and review the new plan before applying it. The [generation safeguards](BACKEND_GENERATION.md#protect-handwritten-work) protect handwritten work and reject output conflicts. Check file and symbol names if binding validation fails. Cargo catches incompatible Rust signatures. Build from the API tree with the handwritten files in place.

```sh
cargo build --locked --release --manifest-path "$out/Cargo.toml" --target-dir "$work/build"
```

Deploy the resulting `$work/build/release/srijika-service` for a matching operating system, architecture and system libraries. The executable uses standard streams, opens no network port and loses its data when it exits. Each process has its own store.

For a network listener, use the [Axum and Hyper hosts](BACKEND_RUST_HTTP.md) with the same generated package.

For transaction-scoped SQL in a custom Rust host, see [PostgreSQL storage](BACKEND_RUST_POSTGRES.md).

For generated operations that persist orders, use the [Rust PostgreSQL application](BACKEND_RUST_OPERATIONS.md).

For another transport, construct a `Request`, call `Service::new(Memory::default())` once and reuse the service's `dispatch(request)` method to obtain a `Reply`. Keep the transport and the `Repository` implementation separate from business logic. A repository transaction must isolate changes and commit them only when the operation succeeds. Replace the fixed demo authentication and in-memory repository before handling real users or persistent data.

This generator requires explicit Rust bindings and canonical managed routes. It rejects route aliases, external routes, gateways, resource references, non-primary unique constraints and required fields without a writable value on create. The service supplies the UUID primary key.

## Test a regenerated service

For a comparison with Hono and the separate Go experiment, see the [Orders compatibility report](BACKEND_GO_PROTOTYPE.md).

From the repository root, enable the Cargo integration tests. The [service test](../packages/developer-engine/test/backend-rust-service.test.ts) sends the generated Fetch client's requests through a test transport to the Rust executable. It also checks a changed action, regeneration and a mismatched callback signature.

```sh
SRIJIKA_TEST_RUST=1 pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts \
  test/backend-rust-service.test.ts test/backend-rust-models.test.ts
```
