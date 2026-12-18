# Declare a resource in Rust

Use this optional syntax with the CLI built from this checkout. A Rust service can keep the [existing TypeScript declaration](BACKEND_COMPILER.md) or use one Rust constant per resource. Either format can feed any registered target. The target selects the [bindings](BACKEND_BINDINGS.md) that implement authentication, policies and actions.

## Write one declaration

Save this file as `src/features/orders/orders.resource.rs` in the API directory. The compiler finds it directly under the feature. No `mod` statement, derive, dependency or build script is needed.

```rust
pub const RESOURCE: &str = r#"{
  "id": "orders",
  "fields": {
    "id": { "type": "uuid", "primary": true },
    "note": { "type": "text", "writable": true, "filter": true },
    "internal_note": { "type": "text", "private": true }
  },
  "operations": {
    "list": { "policy": "staff" },
    "read": { "policy": "staff" }
  }
}"#;
```

- Match the folder, filename and `id` exactly. Keep only one authoritative declaration for each resource across all languages. Different resources can use different formats. For example, a UUID field with `"references": "customers.id"` can point to a primary key declared in TypeScript.
- Use the exact constant name, type and single-hash raw string above with LF or CRLF. Write strict JSON objects, double-quoted strings and booleans. Keep the whole file within 28 nonblank lines including the wrapper. Comments, attributes, additional items, trailing commas, duplicate keys, computed values, macros and includes are rejected. Keep TypeScript field groups when a resource needs multiple files.
- Use the same field flags, operation names and policies as in TypeScript. Private columns remain in the database schema and stay out of public clients. Declare a custom action's input in the resource and bind the implementation separately.
- Review diagnostics at the original Rust file. Lines and columns start at one. Offsets use UTF-16 with an exclusive end. Edit the constant directly. The automated field and operation editor only edits TypeScript declarations.

## Convert an existing service

The following Bash walkthrough uses the [Rust Orders example](../examples/rust-orders/README.md) and its [equivalent Rust declaration](../tests/fixtures/backend/rust-resource/src/features/orders/orders.resource.rs). It includes all six operations, including the typed `cancel` action. Start at the repository root with [development dependencies](DEVELOPMENT.md) installed.

```sh
set -eu
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
api="$work/api"
mkdir "$api"
cp -R examples/rust-orders/src examples/rust-orders/srijika.bindings.json "$api/"
snapshot() {
  node "$cli" backend ir "$api" --target rust > "$work/ir-$1.json"
  node "$cli" backend export "$api" --target rust --json > "$work/api-$1.json"
  node "$cli" backend migrate plan "$api" --target rust --dry-run > "$work/db-$1.json"
}
snapshot before
mv "$api/src/features/orders/orders.resource.ts" "$work/original.ts"
cp tests/fixtures/backend/rust-resource/src/features/orders/orders.resource.rs "$api/src/features/orders/"
snapshot after
for item in ir api db
do
  cmp "$work/$item-before.json" "$work/$item-after.json"
done
node "$cli" backend ir "$api" --target rust --locations
node "$cli" backend generate "$api" --generator rust --json > "$work/plan.json"
cat "$work/plan.json"
```

The comparisons succeed silently. The public export revision covers the contract, OpenAPI and client files. The migration preview on an empty project still shows the initial SQL, identical before and after. Switching formats alone needs no migration. Source locations and the generation plan change. Keep the IR and database artifacts private.

For your own service, commit the replacement and removal together. Stop if any comparison fails. Restore the previous declaration after moving the replacement outside `src`, or review and test an intentional schema change separately. Review the new plan before following the [Rust build and smoke test](../examples/rust-orders/README.md) from the plan application step.

## Build dependencies and checks

The CLI still uses Node.js and its bundled TypeScript parser at build time. Static inspection never invokes Cargo, `build.rs`, macros or application code. Check the declaration's line budget in isolation with `node "$cli" backend check tests/fixtures/backend/rust-resource --architecture-only --target rust`. Use `backend ir --target rust` to validate the managed schema and bindings. Architecture-only checks inspect module ownership separately and may report unresolved generated types in a partial crate.

Building the generated package requires Rust, Cargo and the locked crates. Only build trusted projects. The resulting [Rust service](BACKEND_RUST_SERVICE.md) runs without Node.js. To repeat the conversion and rejection tests, run `pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/backend-declaration-rust.test.ts`.
