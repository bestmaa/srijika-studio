# Generate a Rust API client

Generate a standalone crate for a Rust application consuming any supported service. The crate uses Serde for typed JSON. Your application chooses the transport, authentication and deployment origin. No JavaScript process is required to run the compiled client.

## Choose a source

From the parent of an Orders service named `shop`, choose one of the following commands. For a version 2 workspace, select the workspace root containing `srijika.workspace.json`. A standalone API uses its own root. The first reads Go bindings and the second uses an approved [public snapshot](BACKEND_PUBLIC_API.md) at `shop/approved.json`. Choose a snapshot for architecture-only services.

```sh
srijika sdk generate shop --language rust --target go --json
srijika sdk generate shop --language rust --contract approved.json --json
```

The returned `directory` is relative to `shop`. Copy `Cargo.toml`, `lib.rs` and `contract.json` together to a new sibling named `client` beside your consumer. Only enabled operations and public fields appear in the client. Identifiers that map to the same generated name stop generation. Reserved Rust field names gain a trailing underscore while keeping their original JSON keys.

## Verify a consumer without network requests

Create a Rust binary with `cargo new --bin consumer`. Add the path dependency to its `Cargo.toml` under the existing dependencies heading.

```toml
srijika-client = { path = "../client" }
```

Save this example in `consumer/src/main.rs`. It assumes an Orders list operation with a filterable `note` field. The callback acts as a test transport and returns a local response.

```rust
use srijika_client::{Client, Error, OrdersListQuery, Request, Response};

fn main() -> Result<(), Error> {
    let api = Client::new(|request: Request| {
        assert_eq!(request.method, "GET");
        assert!(request.path.starts_with("/api/orders?"));
        assert!(request.path.contains("filter.note=Lunch%20%26%20tea"));
        Ok(Response {
            status: 200,
            body: br#"{"data":[],"page":{"limit":10,"offset":0,"hasMore":false}}"#.to_vec(),
        })
    });
    let page = api.orders_list(&OrdersListQuery {
        limit: Some(10),
        filter_note: Some("Lunch & tea".into()),
        ..Default::default()
    })?;
    println!("{} rows", page.data.len());
    Ok(())
}
```

Run `cargo run` from the consumer directory. Expect `0 rows`. Cargo may download dependencies on the first build. Keep the consumer lockfile to pin the versions used for release.

## Connect a real service

Implement `Transport::send` or pass a synchronous callback as above. Join the chosen service origin and optional mount with the request's absolute path and encoded query. Set credentials per request. When the optional body is present, send the supplied bytes with the JSON content type. Enforce timeout, redirect and response-size limits in the transport. Return the actual status and body even for HTTP errors. Return a string error only for transport failures. Use a blocking executor when calling this synchronous interface from an asynchronous host.

- `orders_read(id)` expects a hyphenated UUID and returns an `OrdersRow`. Its optional fields cover both missing and null values.
- A required create input is a value. For nullable inputs, `None` omits the field, `Some(None)` sends null and `Some(Some(value))` sets a value. Use `i32` for integer fields. Updates without changes return `Error::Input`.
- For a `mark-ready` action with a required boolean `sent`, use `api.orders_mark_ready(id, &OrdersMarkReadyInput { sent: true })`. Undeclared action inputs use a map of JSON values. A successful delete returns `()`.
- Handle `Error::Api { status, message }` for unexpected HTTP status codes. Separate transport errors from JSON and envelope failures. Check [contract compatibility](BACKEND_PUBLIC_API.md#export-and-compare) when updating a consumer.

The [Rust consumer test](../tests/fixtures/backend/sdk-consumer/orders.rs) exercises reads, writes, filtering, a custom action and error handling. Run it from a source checkout.

```sh
SRIJIKA_TEST_RUST=1 pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/sdk-native.test.ts
```
