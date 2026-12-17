# Call a gateway from Rust or Go

Use a local worker if you already have a tested executable, need a different language or want to isolate a library from the API process. For a small rule you maintain with the API, an ordinary function avoids process startup and JSON conversion. Use HTTP if another team operates the service or the computation needs its own scaling policy.

The [shipping example](../examples/native-gateways/srijika.gateways.json) lets the `orders.quote` action send `grams` to a C worker and save the returned price. Both compiled hosts use the [same wire contract as TypeScript](BACKEND_GATEWAYS.md). They run without a JavaScript intermediary.

## Verify all three hosts

Run from a [source checkout](DEVELOPMENT.md) on Linux or WSL with Go 1.25 or later, the repository Rust toolchain, OpenSSL development headers, a C compiler and PostgreSQL server tools. Use a non-root account. The tests use disposable data.

```sh
SRIJIKA_TEST_GO=1 SRIJIKA_TEST_RUST=1 SRIJIKA_TEST_POSTGRES_BIN="$(pg_config --bindir)" \
  pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts \
  test/backend-gateways.test.ts test/backend-native-gateways.test.ts
```

Confirm that the [TypeScript tests](../packages/developer-engine/test/backend-gateways.test.ts) and the [native tests](../packages/developer-engine/test/backend-native-gateways.test.ts) ran. The [TypeScript](../examples/native-gateways/src/features/orders/operations/quote/quote.ts), [Rust](../examples/native-gateways/src/features/orders/operations/quote/quote.rs) and [Go](../examples/native-gateways/src/features/orders/operations/quote/quote.go) actions use the same input and result fields. Check successful quotes, invalid input, forbidden operations, mismatched replies, worker exit, cancellation, timeouts and shutdown.

## Inspect the contract before installing a worker

The rest of this walkthrough builds both command-line examples in one temporary directory. Keep the variables in the same Bash shell. Start at the repository root.

```sh
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
work="$(mktemp -d)"
api="$work/examples/native-gateways"
mkdir -p "$api" "$work/packages"
cp -R examples/native-gateways/{src,cmd,gateways,Cargo.toml,Cargo.lock,go.mod,srijika.*.json} "$api/"
cp -R packages/{go-storage,go-operations,go-gateways} "$work/packages/"
for dir in crates/{backend-storage,backend-operations,backend-gateways}; do
  mkdir -p "$work/$dir"
  cp -R "$dir/src" "$dir/Cargo.toml" "$work/$dir/"
done
node "$cli" backend impact "$api" --target go --node gateway/shipping --direction upstream
node "$cli" backend impact "$api" --target rust --node gateway/shipping --direction downstream
```

Upstream, expect `external/shipping/carrier-rates` from the [optional manifest](../examples/native-gateways/gateways/shipping.manifest.json). Downstream, expect `orders/operation/quote`. Without a manifest, the [graph](BACKEND_IMPACT_GRAPH.md) records `external/shipping/opaque`. Inspection reads files only. The worker and any HTTP endpoint can be offline.

## Generate and build

The [binding map](../examples/native-gateways/srijika.bindings.json) identifies handwritten callbacks for each target. The gateway declaration selects `native` or `http` and lists the actions allowed to call it. Preview the [generation plans](BACKEND_GENERATION.md) before applying either.

```sh
for target in rust go; do
  node "$cli" backend generate "$api" --generator "${target}-postgres" --json > "$work/$target.json"
  cat "$work/$target.json"
done
```

Check the file changes and stop on a conflict. Apply the reviewed plans. Each target embeds `gateways.json` from its own output directory. This file is generated only when gateways are declared. Keep URLs, platform paths and credentials in deployment configuration.

```sh
for target in rust go; do
  plan="$(node -p 'require(process.argv[1]).planId' "$work/$target.json")"
  node "$cli" backend generate "$api" --generator "${target}-postgres" --apply "$plan"
done
(cd "$work" && GOWORK=off go work init ./examples/native-gateways \
  ./examples/native-gateways/.srijika/generated/backend/go-postgres \
  ./packages/go-storage ./packages/go-operations ./packages/go-gateways)
(cd "$api" && GOWORK="$work/go.work" go build -mod=readonly -o quote ./cmd/quote)
cargo build --locked --manifest-path "$api/Cargo.toml" --target-dir "$api/target"
mkdir -p "$api/bin"
cc -O2 tests/fixtures/backend/shipping.c -o "$api/bin/shipping"
```

The [C program](../tests/fixtures/backend/shipping.c) handles the fixed test frames. For real workers use a JSON parser and enforce the [frame and field limits](BACKEND_GATEWAYS.md#declare-the-contract). The worker should read and flush one response per line and exit at end of input. The Go and Rust clients start a new process for each request. They expect exactly one reply, end of output and a successful exit before the deadline. The TypeScript host can reuse that process.

## Save a quote

Use a new, empty PostgreSQL database for this exercise. Both targets share one migration history. Only the migration job needs `MIGRATION_DATABASE_URL`.

```sh
node "$cli" backend migrate plan "$api" --target go
node "$cli" backend migrate inspect "$api"
```

Review the pending SQL for the Orders table before continuing. Apply it once. A second plan for Rust should propose no SQL.

```sh
node "$cli" backend migrate apply "$api"
unset MIGRATION_DATABASE_URL
node "$cli" backend migrate plan "$api" --target rust --dry-run
```

As the migration owner, grant a [restricted runtime role](BACKEND_POSTGRES.md#separate-credentials) access and insert one test order. Replace `shop_app` with that role's name.

```sql
GRANT USAGE ON SCHEMA srijika_meta, srijika_data TO shop_app;
GRANT SELECT ON srijika_meta.migrations TO shop_app;
GRANT SELECT, UPDATE ON srijika_data.orders TO shop_app;
INSERT INTO srijika_data.orders (id) VALUES ('8ae14446-3d56-4227-a88a-bc39483db2a1');
```

Set `DATABASE_URL` for that role on the same test database. Run each host from the API directory. These commands use a local operator and expose no network listener. In an application, keep the real authentication and operation policies in place.

```sh
node "$cli" backend migrate verify "$api" --target go
node "$cli" backend migrate verify "$api" --target rust
unset SHIPPING_URL
export ORDER_ID=8ae14446-3d56-4227-a88a-bc39483db2a1
(cd "$api" && GRAMS=100 ./quote)
(cd "$api" && GRAMS=100 ./target/debug/srijika-quote)
```

Inspect the JSON `status` and `body` even when the process exits successfully. For 100 grams, expect status 200 and `body.data.shipping_cents` equal to 110. Both actions clear the old price inside the transaction before calling the worker. Force a worker exit and a timeout with the fixture's special inputs.

```sh
(cd "$api" && GRAMS=-1 ./quote)
(cd "$api" && GRAMS=99999 ./target/debug/srijika-quote)
```

Expect 502 for the exit and 504 for the timeout. The old price should still be 110 after both failed actions.

```sql
SELECT shipping_cents FROM srijika_data.orders
WHERE id = '8ae14446-3d56-4227-a88a-bc39483db2a1';
```

## Bind your own operation

Use the matching runtime sources from the same release as your CLI. For a Go workspace, include `packages/go-gateways` in `go.work` alongside the operations and storage modules. For Rust, add `srijika-gateways` as a path dependency on `crates/backend-gateways` as in the [example manifest](../examples/native-gateways/Cargo.toml). Projects without gateways keep their original constructors and dependencies.

Use `srijika.gateways.json` to allow a specific custom operation such as `orders.quote`. Generate again after changing the contract, allowed operations or mode. The generated dispatcher supplies a bound client as the final parameter to a listed action. Use the [Go host](../examples/native-gateways/cmd/quote/main.go) or [Rust host](../examples/native-gateways/src/main.rs) as a starting point. Keep the action name fixed in trusted code. A request body must never select an operation's privileges.

| Task                            | Go                                                                                                                                        | Rust                                                                                          |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Create bindings once at startup | `service.OpenBindings(root, endpoints)` returns hooks, a close function and an error. Pass hooks to `service.NewWithBindings(db, hooks)`. | `generated::Hooks::open(root, endpoints)?` returns shared hooks. Pass a clone to the service. |
| Request the quote in an action  | `bound.Call(ctx, "shipping", map[string]any{"grams": input.F_grams})`                                                                     | `bound.call("shipping", serde_json::json!({"grams": input.f_grams})).await`                   |
| Preserve a failure              | Return the error to the dispatcher. Inspect `gateways.Status(err)` when handling it yourself.                                             | Map `err.status` to the operation error and return it.                                        |
| Shut down                       | Call the returned close function.                                                                                                         | Await `hooks.close()`.                                                                        |

A gateway integer can exceed the int32 range of a resource field. Check the range before converting. The quote action accepts cents from 0 to 2147483647.

Outside a generated service, initialize the [Go client](../packages/go-gateways/go.mod) with `gateways.New(root, contracts, endpoints)` using the bytes in `gateways.json`. The [Rust client](../crates/backend-gateways/Cargo.toml) takes UTF-8 text through `Client::new(root, contracts, endpoints)`. Bind a trusted action with `client.ForOperation("orders.quote")` or `client.for_operation("orders.quote")`. Pass the request context in Go. In Rust, drop the call future on cancellation. Close the client when the host stops.

### Select the deployment platform

Use a regular executable inside the API root. Supply a relative path, without symlinks, shell arguments or a command string. Build for the OS and architecture of the deployed **server**. For example, set `linux-x64` for 64-bit x86 Linux, `darwin-arm64` for Apple silicon or `win32-x64` for 64-bit x86 Windows. A platform key selects a binary. It does not cross-compile one.

For Go, use `gateways.Binding{Executables: map[string]string{gateways.Platform(): "bin/shipping"}}` for the local Unix build. For Rust use `Binding::Native(BTreeMap::from([(platform(), "bin/shipping".into())]))`. Include the `.exe` suffix when that is the installed filename. Deploy the binary and any required libraries with the service.

### Switch to HTTP

Set `gateways.shipping.mode` to `http` in `srijika.gateways.json`, then repeat generation and rebuild both hosts. Reuse the existing Go workspace. Omit the `go work init` and C compilation steps. Set `SHIPPING_URL` to a service implementing the [versioned JSON POST](BACKEND_GATEWAYS.md#wire-format-and-lifecycle). Keep endpoint addresses and credentials outside the client contract.

For your own host, bind `URL` and `Headers` in Go or `Binding::Http { url, headers }` in Rust. Load credentials from trusted server configuration and use HTTPS for remote services. Expect a direct success response. Redirects are rejected.

A failed call should fail the transaction. Database rollback cannot reverse a remote write. Keep retryable calculations pure and [design for idempotency](BACKEND_GATEWAYS.md#side-effects-and-retries) before adding any external effect.
