# Check a Rust backend

Run `srijika backend check [directory] --architecture-only --target rust [--json]` with [CLI 0.16.0](BACKEND_PATHS.md#install-from-npm). The analyzer reads Rust syntax and Cargo manifests offline. It does not run Cargo, build scripts, procedural macros or the application. Use it with plain Rust or a framework of your choice. Keep your own compilation and tests for type checking, visibility and runtime behavior.

For a managed API, see [Rust resource declarations](BACKEND_RUST_DECLARATIONS.md) to define the schema directly in Rust.

For a workspace that also contains Go, run a separate [Go package check](BACKEND_GO_ARCHITECTURE.md) with `--target go` at its module or workspace root.

## Try a standalone application

Start at the repository root with the [development tools](DEVELOPMENT.md) installed. These commands create a disposable binary crate. The Orders feature exposes one operation. The operation owns its calculation, and any feature can use the public money conversion.

```sh
pnpm cli:build
cli=packages/cli/dist/cli.mjs
work="$(mktemp -d)"
app="$work/shop"
cargo new --quiet --offline --bin --vcs none "$app"
orders="$app/src/features/orders"
quote="$orders/operations/quote"
money="$app/src/shared/money"
mkdir -p "$quote" "$money"
printf '%s\n' 'pub(crate) mod orders;' > "$app/src/features/mod.rs"
printf '%s\n' 'mod operations;' 'pub(crate) use operations::quote::quote;' > "$orders/mod.rs"
printf '%s\n' 'pub(super) mod quote;' > "$orders/operations/mod.rs"
printf '%s\n' 'pub(crate) mod money;' > "$app/src/shared/mod.rs"
printf '%s\n' 'mod amounts;' 'pub(crate) use amounts::to_cents as cents;' > "$money/mod.rs"
printf '%s\n' 'pub(crate) fn to_cents(units: u32) -> u32 { units * 100 }' > "$money/amounts.rs"
```

Replace `src/main.rs` with the following entry point.

```rust
mod features;
mod shared;

fn main() {
    let _total = features::orders::quote(2);
}
```

Create `src/features/orders/operations/quote/mod.rs`.

```rust
mod parts;
use crate::shared::money::cents;

pub(crate) fn quote(quantity: u16) -> u32 {
    cents(parts::subtotal(quantity))
}
```

Put the private calculation in `src/features/orders/operations/quote/parts.rs`.

```rust
pub(super) fn subtotal(quantity: u16) -> u32 {
    u32::from(quantity) * 3
}
```

```sh
node "$cli" backend check "$app" --architecture-only --target rust --json
cargo check --offline --manifest-path "$app/Cargo.toml"
```

The first command checks architecture. The second runs Cargo's compiler checks on this trusted example separately. A clean architecture check exits with status 0. Inspect `files` for owners and line counts, `dependencies` for resolved paths and `diagnostics` for failures with file, line and column. Diagnostics produce exit status 1.

## Keep each operation small

- Each handwritten file has a [default limit of **28 meaningful lines**](BACKEND_ARCHITECTURE_ONLY.md#adjust-the-backend-line-limit). Blank and comment-only lines do not count. A closing brace counts. By default the 29th meaningful line triggers `backend/line-limit`. Move a calculation or validation step to a private module like `parts.rs` and keep the operation's public signature in `mod.rs`. An inline `mod parts { ... }` still counts toward its containing file.
- `pub(super)` lets the parent call `subtotal`. Keep the helper inside Quote. A sibling operation or another feature cannot depend on it. Move logic used by several Orders operations into the Orders feature. Expose only the entry point that the application needs.
- For reuse across features, export a small API from `src/shared/<name>/mod.rs`. The example renames `to_cents` to `cents`. Import `crate::shared::money::cents` from outside Money. Importing the private `amounts` module violates Rust visibility (`backend/rust-visibility`) and crosses the [ownership boundary](BACKEND_ANALYZERS.md#keep-code-with-its-owner) (`backend/import`). If two shared capabilities depend on each other, extract their common logic into a third module to resolve `backend/shared-cycle`.

A file module can use a literal `#[path]`. For example, `#[path = "alt/choice.rs"] mod custom;` in `src/lib.rs` loads `src/alt/choice.rs`. A `mod child;` there searches for `src/alt/child.rs` or `src/alt/child/mod.rs`. The Rust import remains `crate::custom::child`. The selected file and its descendants must respect their feature and operation boundaries.

## Check a framework and its macros

For an Axum example, add these two entries under `[dependencies]` in the demo's `Cargo.toml`. The analyzer requires no installed framework. Compiling this variant offline requires the crates in your Cargo cache.

```toml
axum = "0.8"
tokio = { version = "1", features = ["macros", "net", "rt-multi-thread"] }
```

Replace `src/main.rs`. The feature and shared code stay the same.

```rust
mod features;
mod shared;

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let app = axum::Router::new().route("/quote", axum::routing::get(quote));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:3000").await?;
    axum::serve(listener, app).await
}

async fn quote() -> String {
    features::orders::quote(2).to_string()
}
```

An unexpanded macro can hide dependencies. Review uncertain macro invocations, derives and procedural attributes, including `#[tokio::main]` on line 4. Save the reviewed dependencies in the optional `srijika.rust.json` at the checked root.

```json
{
  "version": 1,
  "cfg": ["feature=payments", "unix"],
  "edges": [{ "file": "src/main.rs", "line": 4, "targets": [] }]
}
```

Here `targets: []` records that the runtime attribute introduces no local dependency. If a project macro uses the public money module, declare `"targets": ["src/shared/money/mod.rs"]` at that macro's file and line. Use paths relative to the checked root and one-based line numbers. These edges still undergo ownership checks. A missing or stale declaration produces `backend/rust-edge`. Review the declarations when a macro moves or its expansion changes.

A `macro_rules!` definition can shadow a standard macro. For example, if a module declares its own `assert!` before `mod handlers;`, review uses of `assert!` inside the handlers file and its descendants too. Declare each uncertain invocation at its call site. Use `std::assert!` to request the standard macro explicitly.

The `cfg` array is the exact set of enabled conditions for this analysis. For example, `#[cfg(all(unix, feature = "payments"))]` is active with the settings above. Removing either entry deactivates the item. Supply the normalized strings explicitly. The analyzer never infers them from your machine or a Cargo invocation. Check every configuration you deploy.

Rerun the same architecture check after adding the configuration. It does not open the listener.

## Follow a local Cargo alias

For a package at the workspace root, these entries connect an existing member named `tax-rules` to the alias `fees`. Merge them into the corresponding manifest sections.

```toml
[workspace]
members = ["crates/tax-rules"]

[dependencies]
fees = { package = "tax-rules", path = "crates/tax-rules" }
```

Check the workspace root. A `use fees::rate;` import resolves through `crates/tax-rules/src/lib.rs`. Export `pub fn rate() -> u32 { 5 }` there. Local dependencies must remain inside the selected workspace. Use conventional `src/main.rs` or `src/lib.rs` entries. Resolve ambiguous aliases and missing modules before release.

The scan includes package-root Rust files and `.rs` files under each crate's `src/`. Keep build output in Cargo's `target/` or Srijika's `.srijika/generated/`. Removing a `mod` declaration does not exempt a handwritten file from checks.

Use distinct aliases at module level. Imports inside function blocks are checked conservatively at module scope, so repeated local aliases can produce an ambiguity. The scan accepts up to 128 packages, 2,048 Rust files, 256 KiB per input and 16 MiB across sources and manifests. Run the check from a smaller package directory if the workspace exceeds these limits.
