# Bind business logic to backend operations

Use `srijika.bindings.json` in the API directory to connect a stable operation such as `orders.cancel` to a named implementation per language. Keep the [resource declaration](BACKEND_COMPILER.md) and public route consistent as implementations change. The manifest can also register a second URL for an operation or record a route owned by an independent service.

Use [CLI 0.14.0](BACKEND_PATHS.md#install-from-npm) to select a binding target. Existing TypeScript projects can omit the manifest and keep `operations/cancel/cancel.action.ts` and `actions['orders.cancel']`. A manifest containing only a version and routes retains that convention.

## Try an Orders cancellation

Follow [Install the source build](../examples/node-http/README.md#install-the-source-build) to get a clean temporary consumer. In that directory create a disposable API-only workspace. Use the same shell for the following commands. All file paths below are relative to `shop/apps/api`.

```sh
cli="$PWD/node_modules/.bin/srijika"
"$cli" backend workspace create shop --database sqlite
cd shop/apps/api
mkdir -p src/features/orders/operations/cancel src/shared/access
```

Replace `src/features/orders/orders.resource.ts` in this new workspace. Staff can create and read orders. Only the cancellation action can change the status.

```ts
export default {
  id: 'orders',
  fields: {
    id: { type: 'uuid', primary: true },
    note: { type: 'text', writable: true },
    status: { type: 'text' },
  },
  operations: {
    list: { policy: 'staff' },
    create: { policy: 'staff' },
    cancel: { policy: 'staff', input: {} },
  },
} as const;
```

Put the action in `src/features/orders/operations/cancel/handler.ts`. Use the authorized row and the transaction connection provided by the service. Return the changed row so the runtime can apply field visibility.

```ts
import type { ActionContext } from '@srijika/cli/backend';

export async function revoke({ db, row }: ActionContext) {
  if (row['status'] === 'cancelled') return row;
  const table = db.dialect === 'sqlite' ? 'srijika_data_orders' : 'srijika_data.orders';
  const result = await db.query(
    'UPDATE ' + table + " SET status = 'cancelled' WHERE id = $1 RETURNING *",
    [row['id']],
  );
  const updated = result.rows[0];
  if (!updated) throw new Error('Order unavailable.');
  return updated;
}
```

Put shared identity and policy functions in `src/shared/access/index.ts`. This local example uses a temporary staff credential. Keep the [existing identity provider](BACKEND_OPERATIONS.md#apply-role-grants-to-a-route) and record scopes when integrating a real project.

```ts
import type { Call, Scope } from '@srijika/cli/backend';

export function authenticate(request: Request) {
  const token = process.env['ORDERS_EDIT_TOKEN'];
  return token && request.headers.get('authorization') === 'Bearer ' + token ? 'staff' : null;
}

export function employee({ actor }: Readonly<Call>): Scope | false {
  return actor === 'staff' ? {} : false;
}
```

## Map names and register the functions

Save this as `srijika.bindings.json`. Each explicit target needs a mapping for every custom action, every named policy and the authentication provider. Put actions under `src/features/<resource>/operations/<action>/` and policies and providers in a shared capability. Follow the [ownership and 28-line rules](BACKEND_ANALYZERS.md#keep-code-with-its-owner). Exporting a client leaves handwritten implementations intact.

```json
{
  "version": 1,
  "targets": {
    "typescript": {
      "actions": {
        "orders.cancel": {
          "file": "src/features/orders/operations/cancel/handler.ts",
          "symbol": "revoke"
        }
      },
      "policies": {
        "staff": { "file": "src/shared/access/index.ts", "symbol": "employee" }
      },
      "providers": {
        "authenticate": { "file": "src/shared/access/index.ts", "symbol": "authenticate" }
      }
    }
  },
  "routes": [
    {
      "access": "managed",
      "method": "POST",
      "path": "/api/orders/:id/void",
      "operation": "orders.cancel"
    },
    { "access": "external", "method": "POST", "path": "/hooks/other", "owner": "orders" }
  ]
}
```

Replace `srijika.server.ts` in the example. The compiler checks named TypeScript exports without executing project code. Use named exports for functions or variables initialized directly with a function or arrow. Put shared TypeScript callbacks in the public `src/shared/<capability>/index.ts` entry. Within each callback group use distinct symbol names for implementations in different files. You still import and register them at runtime using the **symbol** names `revoke` and `employee`. Missing callbacks prevent startup.

```ts
import type { RuntimeBindings } from '@srijika/cli/backend';
import { revoke } from './src/features/orders/operations/cancel/handler.ts';
import { authenticate, employee } from './src/shared/access/index.ts';

const grants = new Set([
  'GET /api/orders',
  'POST /api/orders',
  'POST /api/orders/:id/cancel',
  'POST /api/orders/:id/void',
]);
export default {
  authenticate,
  actions: { revoke },
  policies: { employee },
  routeAccess: (actor, code) => actor === 'staff' && grants.has(code),
} satisfies RuntimeBindings;
```

To select a custom authentication function, set the provider's `symbol` to its exported name, for example `identify`, and register `providers: { identify }` in the server file. Keep the required `authenticate` property. A missing selected provider fails startup even if a default exists.

## Check route access

```sh
"$cli" backend bindings . --target typescript --json
"$cli" backend check .
../../../node_modules/.bin/tsc -p tsconfig.json
"$cli" backend migrate plan .
```

The JSON report contains `target`, optional `registration` mappings and `routes`. Each route records its access mode, method, path and owner. A managed route also names the operation and policy. In this example both cancellation paths belong to `src/features/orders/operations/cancel`. The alias has `canonical: false`. Only managed routes are offered to the generated permission editor.

Register up to 256 extra paths. A managed alias must start with `/api/` followed by a literal segment and preserve the method and `:id` requirement. Reserve `/admin`, `/api/_admin` and `/api/_modules`. Missing sources, incomplete mappings, duplicate and overlapping routes fail validation. For instance, two GET paths ending in `/:id` and `/latest` under the same prefix overlap. See [preserving a trailing slash](#preserve-a-trailing-slash) for older clients.

Review the SQL in `migrations/srijika`, then apply it to the new database and start the default host on a free loopback port 3000.

```sh
"$cli" backend migrate apply .
export ORDERS_EDIT_TOKEN="$(node -p 'crypto.randomUUID()')"
HOST=127.0.0.1 "$cli" backend serve . --port 3000 &
listener=$!
```

Once the server is listening, run this check in the same shell. It creates an order, cancels it through the alias and checks the canonical response and denied requests.

```sh
node --input-type=module-typescript <<'TS'
import assert from 'node:assert/strict';
const origin = 'http://127.0.0.1:3000';
const headers = {
  'content-type': 'application/json',
  authorization: 'Bearer ' + process.env['ORDERS_EDIT_TOKEN'],
};
function post(path: string, body = '{}') {
  return fetch(origin + path, { method: 'POST', headers, body });
}
const result = await post('/api/orders', '{"note":"Test"}');
assert.equal(result.status, 201);
const order = await result.json() as { data: { id: string } };
const path = '/api/orders/' + order.data.id;
for (const action of ['/void', '/cancel']) {
  const response = await post(path + action);
  assert.equal(response.status, 200);
  const body = await response.json() as { data: { status: string } };
  assert.equal(body.data.status, 'cancelled');
}
assert.equal((await fetch(origin + '/api/orders')).status, 403);
assert.equal((await post(path + '/unknown')).status, 404);
assert.equal((await post('/hooks/other')).status, 404);
console.log('Orders route checks passed.');
TS
kill -TERM "$listener"
wait "$listener"
unset ORDERS_EDIT_TOKEN
```

With `routeAccess` configured, an alias needs **both** its own grant and the canonical grant. Removing either denies the alias. A direct service call still checks the canonical grant and operation policy. Keep the canonical URL for [generated clients](BACKEND_PUBLIC_API.md).

An `external` route records ownership only. The dispatcher leaves `/hooks/other` unmounted. The external owner must implement the URL, authenticate callers and enforce access independently.

## Plan a different target

TypeScript is the default. Point Rust entries at `.rs` files, Go at `.go` and Python at `.py`, preserving the same operation owners and policy identifiers. The example above includes only TypeScript. Selecting `rust`, `go` or `python` before adding that target returns a `backend/bindings` diagnostic and exit status 1.

After adding a target, select it separately for each command. In the temporary consumer use `"$cli"` in place of `srijika`. Substitute `go`, `python` or `typescript` for `rust` as needed.

| Command from the API directory                    | Output                                                                                                                                                                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `srijika backend bindings . --target rust --json` | Rust files and symbols, managed routes including aliases, and external owners.                                                                                                                          |
| `srijika backend ir . --target rust`              | The [portable IR](BACKEND_IR.md) after validating the Rust mapping. It keeps canonical operations and policy identifiers. Implementation files, aliases and external routes stay in the binding report. |
| `srijika backend ir . --target rust --locations`  | A separate map of declaration identifiers to source locations.                                                                                                                                          |

For these targets the check looks for the named `fn`, `func` or `def` in the specified file. This is a preliminary source check. Compile or type-check and test each implementation with its own toolchain.

To compile native operations from handwritten bindings, see the [Rust](BACKEND_RUST_SERVICE.md) and [Go](BACKEND_GO_SERVICE.md) service guides. The CLI does not install a native host or translate TypeScript callbacks. Port the business logic, policy and authentication behavior by hand, or keep the operation local and call a [gateway](BACKEND_GATEWAYS.md) for work performed by another process. A manifest with only native targets cannot start a TypeScript service. Add a complete TypeScript target to keep serving through Hono or another [HTTP adapter](BACKEND_ADAPTERS.md).

## Preserve a trailing slash

An existing client may still call `GET /api/legacy/orders/91520268-7e64-4017-9675-c32341b21aee/`. Add an entry to the
top-level `routes` array in `srijika.bindings.json` for each exact path and method
you need. This example maps a list and a detail endpoint to the existing Orders policies.
Use the actual UUID for a detail request.

```json
[
  {
    "access": "managed",
    "method": "GET",
    "path": "/api/legacy/orders/",
    "operation": "orders.list",
    "preserveTrailingSlash": true
  },
  {
    "access": "managed",
    "method": "GET",
    "path": "/api/legacy/orders/:id/",
    "operation": "orders.read",
    "preserveTrailingSlash": true
  }
]
```

Each path must have exactly one final slash when the flag is present. Omit the flag
for ordinary paths. Neither form implicitly enables the other. Declare two entries
if old clients use both spellings of an alias. Duplicate separators, reserved
segments, wildcards and overlaps still fail validation. A trailing slash cannot
stand in for an empty `:id`.

For the first entry, grant both `GET /api/legacy/orders/` and `GET /api/orders`
when using route grants. Check the alias with and without credentials and confirm
the query, request body, response status and row visibility match the canonical
operation. A redirect from a proxy or router can change how a client sends a write.
Forward the original request unchanged.

The TypeScript dispatcher and the [Go PostgreSQL host](BACKEND_GO_HTTP.md#keep-existing-go-urls)
serve these aliases. Generated OpenAPI, the client and canonical grants keep their
existing paths. The in-memory Go generator and the Rust and Python services do not
serve trailing slash aliases. For routes outside `/api/`, use an `external` entry
with the same flag and keep authentication and handling in the existing application.
