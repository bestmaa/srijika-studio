# Run a hybrid Orders API in Go or Rust

Create a headless service, change the shipping fee and test cancellation with the generated client. The server uses local SQLite. The HTTP host is Go `net/http` or Rust Axum with Tokio. Both expose the same Orders API.

**Use [CLI 0.13.0](BACKEND_PATHS.md#install-the-candidate).** Pack the checkout or [install from npm after publication](BACKEND_PATHS.md#install-from-npm-after-publication). The 0.11.0 baseline predates these native commands. Keep the same Bash shell on Linux or WSL so `cli` points at the installed candidate and `work` at the temporary directory.

## What to install

| Task                                         | Go                                                                                                                         | Rust                                                                            |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Generate, inspect and run the example client | Node.js 22.23.4                                                                                                            | Node.js 22.23.4                                                                 |
| Build this SQLite service                    | Go 1.25 or newer, a C compiler, `CGO_ENABLED=1`                                                                            | Rust and Cargo 1.97.1, a C compiler, `pkg-config` and OpenSSL development files |
| Run the built service                        | Native binary with its system libraries, the API database selection, writable local data directory and runtime credentials | Same, including the linked TLS libraries                                        |

Have dependencies available through the toolchain caches or registries. The compiled API needs neither Node.js nor the compilers. Both SQLite builds include the database engine. Use one process per database file.

## Create the workspace

Set `target=go` or `target=rust`. To try both, finish the first run and repeat from here with the other target. Use a new directory for each project.

```sh
target=go
cd "$work/native"
node "$cli" backend workspace create "$target" --target "$target" --mode hybrid --database sqlite --json
cd "$target"
api=apps/api
cat srijika.backend.json
node "$cli" backend bindings "$api" --target "$target" --json
node "$cli" backend impact . --node orders/implementation/cancel --direction upstream --limit 50 --json
```

Check for `"adapter": "starter"`, `"auth": "custom"` and `"database": "sqlite"`. This example has a disposable bearer credential and no admin. For first-owner setup, create a separate workspace with `--apps admin` and use [managed accounts and the static admin](BACKEND_STATIC_ADMIN.md).

The binding for `orders.cancel` names the handwritten function. The [impact trace](BACKEND_IMPACT_GRAPH.md) leads to its shipping helper. Paths in the following table are relative to `apps/api`.

| Purpose                 | Go                                                                   | Rust                                                              |
| ----------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Edit the action         | `src/features/orders/operations/cancel/cancel.go`, function `Cancel` | `src/features/orders/operations/cancel/mod.rs`, function `cancel` |
| Edit the fee            | `src/shared/shipping/quote.go`                                       | `src/features/orders/operations/cancel/shipping.rs`               |
| Inspect generated types | `.srijika/generated/backend/go-postgres/model/models.go`             | `.srijika/generated/backend/rust-postgres/models.rs`              |

## Change the action and check ownership

In the fee file, change `100 + grams` to `125 + grams`. Keep the division by ten and the range check. The final calculation in Go is `return 125 + grams/10, nil`. In Rust it is `Ok(125 + grams / 10)`.

The cancellation directory owns the action. Keep private helpers inside that operation and reusable code under `src/shared`. The architecture check counts up to 28 meaningful lines per handwritten file, excluding blank and comment-only lines. Split additional work into files within the same owner.

```sh
node "$cli" backend check "$api" --architecture-only --target "$target" --json
generator="$target-postgres"
node "$cli" backend generate "$api" --generator "$generator" --dry-run --json > plan.json
node -p "require('./plan.json').changes"
```

Expect empty `diagnostics`. The generator name ends in `-postgres` for both native database choices. The driver is in `apps/api/srijika.database.json`. A fee-only edit leaves every generated file `unchanged`. Stop on a conflict. Review the plan before applying it.

```sh
plan="$(node -p "require('./plan.json').planId")"
node "$cli" backend generate "$api" --generator "$generator" --apply "$plan" --json
node "$cli" backend migrate plan "$api" --target "$target" --json
```

The edited helper stays intact. The server manifest under `.srijika/generated/backend/$generator` records file hashes and sources. Keep that directory private. Use `packages/api-client` from the workspace root for consumers. Review migration `000001` for the local Orders and Items tables.

## Build and run

Apply the reviewed migration in this new workspace. Expect `applied` to contain `000001` and `pending` to be empty.

```sh
node "$cli" backend migrate apply "$api" --json
if [ "$target" = go ]; then
  CGO_ENABLED=1 go build -mod=readonly -o orders ./apps/api/cmd/orders
  bin=./orders
else
  cargo build --quiet --locked --manifest-path apps/api/Cargo.toml --target-dir target
  bin=./target/debug/srijika-orders
fi
export SRIJIKA_EDITOR_TOKEN="$(node -p "require('node:crypto').randomUUID()")"
"$bin" --port 0 > address.txt &
pid=$!
```

Wait for `address.txt` to contain the loopback URL. Run the following check once in the workspace root. A second submission of the unique note `Lunch` will conflict.

```sh
export API="$(cat address.txt)"
node --input-type=module - <<'NODE'
import { createClient } from './packages/api-client/client.mjs';
const baseUrl = process.env.API;
const headers = { authorization: 'Bearer ' + process.env.SRIJIKA_EDITOR_TOKEN };
const { orders } = createClient({ baseUrl, headers });
const { data: row } = await orders.create({ input: { note: 'Lunch' } });
const id = row.id;
if (!id || 'internal_note' in row) throw Error('Unexpected public row');
try {
  await orders.cancel({ id, input: { grams: -1 } });
  throw Error('Expected a failed quote');
} catch (error) {
  if (error.status !== 502) throw error;
}
const ticket = await fetch(baseUrl + '/api/tickets/' + id, { headers });
const before = (await ticket.json()).data;
if (!ticket.ok || before.id !== id || before.status !== null) throw Error('Rollback');
const cancel = () => orders.cancel({ id, input: { grams: 100 } });
const { data } = await cancel();
const replay = await cancel();
if (data.shipping_cents !== 135 || replay.data.cancel_count !== 1) throw Error('Cancellation');
console.log(data.status, data.shipping_cents, replay.data.cancel_count);
NODE
```

Expect `cancelled 135 1`. A negative weight first causes the sample shipping helper to return a 502 error. Reading through the ticket alias proves the provisional state rolled back. The valid request charges 125 cents plus ten cents for 100 grams. Replaying it leaves the cancellation count at one.

Stop the process before another writer opens SQLite. Check that the same migration is still applied.

```sh
kill -TERM "$pid"
wait "$pid"
unset SRIJIKA_EDITOR_TOKEN API
node "$cli" backend migrate inspect "$api" --json
```

## Port your own action

1. Preserve its resource ID, route, input fields, policy, success response and error behavior. The native samples declare `orders.cancel` with required integer `grams`. The TypeScript hybrid starter has a different sample, `orders.annotate`. Match your own declarations explicitly.
2. In `srijika.bindings.json` register the destination target’s function under `targets.go.actions` or `targets.rust.actions`. Include the target’s authentication and policy bindings. Follow the [binding rules](BACKEND_BINDINGS.md) for source ownership.
3. Implement the rule with generated types. In Go use `model.Row_orders`, `model.Action_orders_cancel` and `input.F_grams`. In Rust use `r_orders::Row`, `r_orders::Action_cancel` and `input.f_grams`. Use the supplied transaction, bind SQL parameters, keep the record ID and return the complete stored row. The runtime projects the public fields. Test custom SQL on each selected database.
4. Recheck generation, compile and replay the same client against both services. Include denied requests, failures after a write and duplicate submissions. Compare OpenAPI and the resulting data. Generated bindings call the named function. They cannot translate application logic between languages.

## Prepare a deployment

Replace the example bearer provider and keep service credentials out of browser code. For multiple instances, [move to PostgreSQL](BACKEND_NATIVE_SQLITE.md) and use a restricted runtime login. Review [existing PostgreSQL data](BACKEND_DISCOVERY.md) before adoption. Keep migration credentials separate.

Use the [Go release and rollback guide](BACKEND_GO_ROLLOUT.md) or the [Rust release and rollback guide](BACKEND_RUST_ROLLOUT.md) for a release build, TLS requirements, history checks, readiness and a staged return to the previous server. The static Go container example uses a PostgreSQL-only build. Keep old binaries, clients and reviewed migration history available. Rehearse the switch on a restored database. A runtime rollback leaves committed writes in place.

Compare [measured costs and limits](BACKEND_BENCHMARKS.md) against your own workload. The published HTTP results use PostgreSQL. This local exercise checks behavior on SQLite.
