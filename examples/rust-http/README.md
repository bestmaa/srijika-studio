# Serve Rust Orders over HTTP

Run the same [Orders feature](../rust-orders/src/features/orders/orders.resource.ts) on Axum or a minimal Hyper host. Both use Tokio and the generated Rust service. This local example accepts a fixed demo credential and stores data in memory. Each process starts with an empty store.

## Prepare the service

Start in a [source checkout](../../docs/DEVELOPMENT.md) with the workspace dependencies and Rust toolchain installed. These Linux or WSL commands create a disposable copy. Keep `rust-http` and `rust-orders` beside each other so Cargo can find the generated package.

```sh
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
api="$work/rust-orders"
mkdir "$api"
cp -R examples/rust-orders/src examples/rust-orders/srijika.bindings.json "$api/"
cp -R examples/rust-http "$work/rust-http"
node "$cli" backend generate "$api" --generator rust --json > "$work/plan.json"
cat "$work/plan.json"
```

Review the plan and stop on conflicts. In the same shell, apply it, build the Axum binary and start the listener. Cargo needs the locked crates in its cache or access to the registry.

```sh
plan="$(node -p 'require(process.argv[1]).planId' "$work/plan.json")"
node "$cli" backend generate "$api" --generator rust --apply "$plan" --json
cd "$work/rust-http"
cargo build --locked --target-dir "$work/build" --bin srijika-axum
"$work/build/debug/srijika-axum" --port 0 --concurrency 2 --deadline-ms 1000
```

## Try the routes

The first line prints a loopback URL with an available port. In another terminal, set `origin` to that URL, replacing `PORT` below.

```sh
origin='http://127.0.0.1:PORT'
curl -i "$origin/api/orders"
curl -i "$origin/api/orders" \
  -H 'Authorization: Bearer demo' \
  -H 'Content-Type: application/json' \
  --data '{"note":"Lunch","amount":1200}'
curl -i "$origin/api/orders?filter.note=Lunch&limit=1" -H 'Authorization: Bearer demo'
```

Expect 403 without credentials, 201 on create and 200 for the filtered list. Check that the list contains the same ID and omits `internal_note`.

## Switch to Hyper

Press Ctrl+C in the first terminal and wait for shutdown. From the same `$work/rust-http` directory, build the alternative without the default Axum feature.

```sh
cargo build --locked --target-dir "$work/build" --no-default-features --bin srijika-hyper
"$work/build/debug/srijika-hyper" --port 0 --concurrency 2 --deadline-ms 1000
```

Repeat the requests with the new URL. The operation definitions, staff policy and cancellation action are unchanged. Stop the second host with Ctrl+C. See [Rust HTTP adapters](../../docs/BACKEND_RUST_HTTP.md) to use another router, isolate expensive work and run the conformance tests.
