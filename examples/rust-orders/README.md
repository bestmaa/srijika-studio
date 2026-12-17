# Rust Orders

This example generates a Rust service from an [Orders declaration](src/features/orders/orders.resource.ts) and [named Rust bindings](srijika.bindings.json). It stores orders in memory and reads one JSON request per line from standard input. The demo accepts the literal header `authorization: Bearer demo`. Keep this sample local.

## Preview the package

Use a [source checkout](../../docs/DEVELOPMENT.md) with the workspace dependencies installed. From the repository root, copy the handwritten inputs to a temporary API directory. Run all commands in the same shell.

```sh
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
api="$work/api"
mkdir "$api"
cp -R examples/rust-orders/src examples/rust-orders/srijika.bindings.json "$api/"
node "$cli" backend bindings "$api" --target rust --json
node "$cli" backend generate "$api" --generator rust --json > "$work/plan.json"
cat "$work/plan.json"
```

Review the generated file paths and changes. Stop if the preview fails or reports conflicts. The next commands apply that exact plan and build the executable with the generated Cargo lockfile. Keep the build directory outside the generated tree.

```sh
plan="$(node -p 'require(process.argv[1]).planId' "$work/plan.json")"
node "$cli" backend generate "$api" --generator rust --apply "$plan" --json
out="$api/.srijika/generated/backend/rust"
cargo build --locked --manifest-path "$out/Cargo.toml" --target-dir "$work/build"
bin="$work/build/debug/srijika-service"
```

## Run without Node.js

This Linux or WSL check starts the binary with an empty executable search directory. It sends four requests in the same process.

```sh
mkdir "$work/empty"
env -i PATH="$work/empty" "$bin" <<'NDJSON'
{"method":"GET","path":"/api/orders"}
{"method":"POST","path":"/api/orders","headers":{"authorization":"Bearer demo"},"body":{}}
{"method":"POST","path":"/api/orders","headers":{"authorization":"Bearer demo"},"body":{"note":"Lunch","amount":1200,"paid":false}}
{"method":"GET","path":"/api/orders?filter.note=Lunch&limit=1","headers":{"authorization":"Bearer demo"}}
NDJSON
```

Expect four JSON replies. The first two return 403 for missing access and 400 for missing `note`. Creation returns 201 with an ID. The last request returns 200 with the matching order and page metadata. The process exits at end of input and discards its rows.

Continue with the [Rust service guide](../../docs/BACKEND_RUST_SERVICE.md) to update, cancel and delete an order, change the handwritten action, and rebuild.

To serve these operations over HTTP, follow the [Axum and Hyper walkthrough](../rust-http/README.md).
