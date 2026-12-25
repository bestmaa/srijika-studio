# Connect several services to one frontend

Use the [version 3 registry](MIXED_WORKSPACES.md) in a parent directory.
An API can be a standalone declared backend or an independent service
workspace with its own version 2 manifest. Give each provider a stable ID.
The example below uses two services whose Orders APIs have identical paths
but different owners.

```sh
srijika backend workspace create stock --target go --mode hybrid --database sqlite
srijika backend workspace create prices --target rust --mode hybrid --database sqlite
srijika init web --name store
```

Save `srijika.workspace.json` next to these directories.

```json
{
  "version": 3,
  "apps": [
    {
      "id": "stock",
      "root": "stock",
      "kind": "service",
      "mount": "/stock",
      "owner": "operations",
      "contractVersion": "1.2.0",
      "dependsOn": []
    },
    {
      "id": "prices",
      "root": "prices",
      "kind": "service",
      "mount": "/prices",
      "owner": "pricing",
      "contractVersion": "2.0.0",
      "dependsOn": []
    },
    { "id": "store", "root": "web", "kind": "react", "dependsOn": ["stock", "prices"] }
  ]
}
```

`owner` is an optional short team ID. `contractVersion` records an optional
major.minor.patch version for a service or API. The generated binding
manifest also records the actual contract hash. A version label alone does
not prove compatibility. `dependsOn` lists unique direct dependency IDs.
Unknown IDs and self-dependencies are rejected. If a service calls another
service, add the provider's ID to the caller's array too.

## Bind a frontend

```sh
srijika workspace inspect . --json
srijika workspace bind . --app store --json
```

Copy the contents of the printed `.srijika/generated/bindings/<revision>`
directory into `web/src/shared/api`, preserving `services/<id>/client.ts`.
Use the generated factory from a connector or a shared service module.

```ts
import { createServices } from './services.js';

const services = createServices({
  stock: { baseUrl: 'https://shop.example' },
  prices: { baseUrl: 'https://shop.example', fetch: globalThis.fetch },
});

const inventory = await services.stock.orders.list();
const pricing = await services.prices.orders.list();
```

The two requests use `/stock/api/orders` and `/prices/api/orders`.
Configure a reverse proxy that strips the mount before forwarding to the
matching service. For direct service origins, omit the mounts and supply a
different origin per service. Use the generated client's headers callback
for the current user. Keep server tokens and deployment URLs out of the
registry. Generating clients does not start a server, grant access or
configure a proxy.

Only direct API and service dependencies with public declarations can
generate bindings. For a source-only backend, keep the dependency in the
graph and use a hand-written adapter or an [approved public snapshot](BACKEND_SDK.md).
A registered package can be a graph dependency without exposing HTTP routes.

## Trace a request to storage

This workflow requires a development build after 0.21.0. It reads saved
declarations and source. It never opens a database or reads live rows.
Use a scratch directory with copies of the [Rust orders](../examples/rust-orders)
and [Python orders](../examples/python-orders) examples named `north` and
`south`. Put `{"version":1,"driver":"postgres"}` in each API's
`srijika.database.json`. Both examples bind `orders.cancel` to a named
function in `srijika.bindings.json`.

Register these providers and a React project in `srijika.workspace.json`.

```json
{
  "version": 3,
  "apps": [
    {
      "id": "north",
      "root": "north",
      "kind": "api",
      "mount": "/north",
      "databaseRef": "primary",
      "dependsOn": []
    },
    {
      "id": "south",
      "root": "south",
      "kind": "api",
      "mount": "/south",
      "databaseRef": "primary",
      "dependsOn": [],
      "storageMappings": [
        { "operation": "orders.cancel", "provider": "mysql", "databaseRef": "archive" },
        { "operation": "orders.cancel", "provider": "ledger-store", "databaseRef": "ledger" }
      ]
    },
    { "id": "shop", "root": "web", "kind": "react", "dependsOn": ["north", "south"] }
  ]
}
```

Add these calls to `web/src/Orders.tsx`. The scanner needs only the saved
file. The example IDs are placeholders for analysis.

```ts
fetch('/north/api/orders/123/cancel', { method: 'POST' });
fetch('/south/api/orders/123/cancel', { method: 'POST' });
fetch('/south/api/orders');
```

```sh
srijika workspace graph . --node 'shop::request/src/Orders.tsx#1' --trace-storage forward --json
srijika workspace graph . --node 'shop::request/src/Orders.tsx#2' --trace-storage forward --json
srijika workspace graph . --node south::mixed/storage/external/mysql/archive --trace-storage reverse --json
```

The first call reaches `north::orders/contract/cancel`, the Rust `cancel`
function, the PostgreSQL driver and the `primary` reference. The second
reaches the Python function and its separately declared external adapters.
The reverse query reaches only the second call. The list operation, shared
database name and application dependencies cannot establish that another
request uses the archive.

A frontend inside a registered version 2 service can also call its own
API directly. For example, `fetch('/api/orders')` can match the service's
local list route without the version 3 mount. Every request variant must
resolve to the same local route. If another provider also matches that
URL, the trace stops and reports the overlap.

Each hop includes a source location and evidence. `observed` records a
binding declaration. `inferred` covers a local or mounted route match,
a managed operation's configured driver or a reviewed external mapping.
Built-in operations point to their resource declaration. Custom actions
point to their named function. Check the implementation before relying on
a mapping. A declaration cannot prove which branch ran or which tables
were accessed.

An API or service can declare up to 256 `storageMappings`. Use a registered
Rust or Python action and short lowercase kebab-case provider and database
IDs. Each external ID belongs to one provider in this app and must differ
from the managed `databaseRef`. MySQL is an example of an external
provider. The mapping supplies graph metadata only. There is no managed
MySQL runtime. Keep credentials and connection strings out of the registry.

A dynamic request, overlapping mounts or missing evidence can leave
`unresolved: true`. Check `withheld` and `requiresFullVerification` too.
Use [graph pagination](WORKSPACE-GRAPH.md) with the same node, direction
and revision. The read-only `srijika_workspace_graph` query accepts
`traceStorage` set to `forward` or `reverse`. Run the offline fixture with
`pnpm exec vitest run tests/unit/workspace-graph-storage.unit.test.ts`.

## Block a breaking update

Copy the last approved `services/stock/binding.json` from a released
binding into `approved/stock.json` under the registry. Keep this baseline
fixed in review. Run this check before refreshing the client.

```sh
srijika workspace contracts . --app stock --previous approved/stock.json --json
```

The binding snapshot fixes both the provider ID and its mount. A changed
mount can break every resolved URL even if the public schema is unchanged.
An older `contract.json` is still accepted for declaration-only comparisons.
Keep the approved copy under a path allowed by your disclosure policy.
If a provider or consumer withholds binding metadata, generation stops
before writing a new binding. Discovery omits hidden fields and roots.

Exit status 1 indicates a failure. Inspect `breakingChanges` for removed
methods, field changes, incompatible inputs or changed policies. The
`consumers` list follows declared dependencies transitively, including
consumers of consumers. Test each affected integration before approving
a replacement baseline. An HTTP runtime still needs integration tests.

## Focus on one change

```sh
srijika workspace graph . --node stock::orders/field/note --compact --tokens 650
srijika workspace build . --changed stock/apps/api/src/features/orders/orders.resource.ts --json
srijika workspace check . --strict --project-id store --json
```

Compact pages include the owner, source location, a dependency reference
when available and the number of reachable tests. The token budget uses
three bytes per estimated token. Follow `nextOffset` with `--offset` and
`--revision` until it is null. Restart after an edit. A smaller page does
not establish complete coverage.

The planner follows declared dependencies at application granularity.
Declaring `dependsOn` on **every** app, including empty arrays on leaves,
asserts that the cross-language dependency map is complete. Review native
calls when making this assertion. Without it, native roots retain the
conservative full plan. Unresolved requests, unsupported inputs, withheld
evidence and ambiguous clients can still widen a build. A manual native
build remains visible with `complete: false`. Run each owning project's
required commands and use a [full plan](WORKSPACE-BUILD.md) before release.
See [development startup](WORKSPACE-DEV.md) for reviewed local commands.
