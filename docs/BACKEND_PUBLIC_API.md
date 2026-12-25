# Use a resource API from a separate app

Use `srijika backend export` to generate a version 1 public contract, OpenAPI and a typed Fetch client from the [shared backend model](BACKEND_IR.md). The public contract uses canonical URLs and stable policy identifiers. Private fields, disabled operations, implementation symbols, source paths, route aliases and routes owned by other services stay out of the client.

## Export and compare

Use [CLI 0.20.0](BACKEND_PATHS.md#install-from-npm) for target selection. The example below uses a [source checkout](DEVELOPMENT.md). From the repository root, create a disposable workspace. The starter includes a copy of its first export under `packages/api-client`. Use it as the approved version for this exercise.

```sh
pnpm cli:build
cli=packages/cli/dist/cli.mjs
work="$(mktemp -d)"
node "$cli" backend workspace create "$work/shop" --database sqlite --auth custom
api="$work/shop/apps/api"
cp "$work/shop/packages/api-client/contract.json" "$api/released.json"
node "$cli" backend export "$api" --target typescript --previous released.json --react --json
```

Expect exit status 0 and an empty `breakingChanges` array. TypeScript is the default target. Pass a path relative to the API directory for `--previous`. A blank path exits with a nonzero status. **Omitting `--previous` skips the comparison.** In CI, retrieve the last approved `contract.json` from the released client package. Keep that baseline fixed throughout the rollout.

Read `directory` relative to the API root. It points to `.srijika/generated/contracts/<revision>`. Package the files listed in `files` together. Keep `serverDirectory` private because its database row types include private fields.

| Public file                  | Contents                                                                               |
| ---------------------------- | -------------------------------------------------------------------------------------- |
| `contract.json`              | Public fields, operations, query capabilities and policy IDs                           |
| `openapi.json`               | OpenAPI 3.1 paths, parameters, bodies, response schemas, errors and `x-srijika-policy` |
| `client.ts`                  | Typed client source, inputs, results and runtime decoders                              |
| `client.mjs`, `client.d.mts` | Fetch client and matching TypeScript declarations                                      |
| `hooks.ts`                   | React hooks when `--react` is present                                                  |

## Reuse the client

Copy the public files into `contracts/` in your consumer. Use the same client code for both servers and pass the origin and current user's token at runtime. For the starter, a read token is enough to list orders. Keep service credentials on the server. For a browser on another origin, configure the API's allowed origins and headers.

```ts
import { createClient } from './contracts/client.mjs';

export function listOrders(baseUrl: string, token: string) {
  const client = createClient({
    baseUrl,
    headers: { Authorization: 'Bearer ' + token },
  });
  return client.orders.list({
    query: { limit: 20, offset: 0, sort: '-note', 'filter.note': 'Lunch' },
  });
}
```

When upgrading declarations, use `Input<'orders', 'list'>` and `Result<'orders', 'list'>` for an enabled method. `Resources['orders']` omits helpers for disabled operations. Update any code that assumed every resource had `create`, `update`, `query` or `actions` and type-check the consuming app.

For React, keep `client.ts` beside `hooks.ts` and compile both in the consuming app. Import `createHooks` from `./contracts/hooks.js` using TypeScript module resolution. Create `const hooks = createHooks(client)` once per client. In the component, use `hooks.orders.useList({ query: { limit: 20 } })` and `const create = hooks.orders.useCreate()`. An event handler can call `await create.run({ input: { note: 'Lunch' } })` for a user with write access. Success refreshes mounted Orders queries.

### Switch services and account scopes

Use one stable client per service. On a shared origin, set `mount` explicitly. The same generated client can reach two deployments with identical resources.

```ts
import { createClient } from './contracts/client.mjs';
import { createHooks } from './contracts/hooks.js';

const baseUrl = 'https://example.org';
const stock = createClient({ baseUrl, mount: '/stock' });
const pricing = createClient({ baseUrl, mount: '/pricing' });
const stockHooks = createHooks(stock);
const pricingHooks = createHooks(pricing);
```

Listing orders through these clients calls `/stock/api/orders` and `/pricing/api/orders`. Configure the reverse proxy or server to accept the same prefixes. A path in `baseUrl` alone is ignored. Omit `mount` or use `/` for canonical paths. Use a leading slash and up to 256 characters, with letters, digits, underscores or hyphens in each segment. A trailing slash is optional. The client rejects external URLs, traversal, encoded segments, queries and fragments in the mount.

A mounted data view can switch between the two hook sets. Reads clear the previous data immediately, cancel outstanding requests and discard late results. If a client uses dynamic credentials and stays the same across sign-ins, create a new hook set with `createHooks(stock, { sessionKey: accountRevision })` whenever the account or permission scope changes. Use a non-secret string that changes at each transition. Never pass tokens as session keys. Keep the returned hooks stable between transitions. Cancellation cannot undo writes already processed by the server.

The generator includes only the helpers required by enabled operations. Read-only, mutation-only and mixed APIs can use TypeScript's `noUnusedLocals` and `noUnusedParameters` checks.

## Preserve the HTTP contract

| Operation       | What a replacement server must preserve                                                                                                                                                                                                       |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| List            | `GET /api/orders` returns 200 and `{ data, page: { limit, offset, hasMore } }`. Use each query parameter once. The default page has limit 25 and offset 0. Limits are 1–100 and offsets are nonnegative safe integers.                        |
| Filter and sort | Use `filter.note=Lunch` for equality and `sort=-note` for descending order. Use URL encoding for values. Only declared filter and sort fields are available.                                                                                  |
| Read and write  | Read uses a hyphenated UUID at `/api/orders/{id}`. Create returns 201. Read, update and custom actions return 200. Each returns `{ data }`. A policy may omit fields from a row. Delete, when enabled, returns 204 with no body.              |
| Input           | Send JSON for POST and PATCH. Supply all required writable fields on create and at least one writable field on update. Include required action inputs. Omit optional fields to leave them unchanged on update. Send `null` only when allowed. |
| Values          | Use signed 32-bit integers from −2,147,483,648 to 2,147,483,647. Preserve offset and fractional digits in timestamp inputs and filters. Return timestamps in UTC with three fractional digits, as in `2026-01-02T03:04:05.123Z`.              |
| Errors          | Preserve HTTP status codes and `{ error: string }`. The client throws `ApiError` with the HTTP status for unsuccessful responses. An unexpected success status or malformed result fails client validation.                                   |

## Roll out another backend

1. Keep the approved client, canonical routes and policy IDs fixed. In a project with [bindings for both targets](BACKEND_BINDINGS.md#plan-a-different-target), run the comparison above for each profile. Replace `typescript` with `rust`, `go` or `python` for the candidate. The starter only has TypeScript. Target selection checks the binding sources for export. It does not install or run a native host.
2. Use identical options, including `--react`, when comparing `revision` and public files. A binding-only switch should produce identical files. Keep the approved client deployed. Review policy implementations separately because two functions can share a policy ID and enforce different permissions.
3. Run that client against both services in staging, including denied requests, pagination, writes and errors. Use the [Orders compatibility suite](BACKEND_ORDERS_COMPATIBILITY.md) with its dedicated fixture. Check [database compatibility](BACKEND_POSTGRES.md) before sharing traffic.
4. Direct a small share of traffic to the candidate behind the existing origin. Compare error rates, response shapes and authorization decisions. Increase traffic only after checks pass. Keep the previous service available to reverse the traffic shift.

Run the [portable client tests](../packages/developer-engine/test/backend-portable-contract.test.ts) from the repository root to compare all four binding profiles and exercise one client against Hono and the Node HTTP example.

```sh
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/backend-portable-contract.test.ts
```

## Handle an intentional break

Try removing the `note` field from `src/features/orders/orders.resource.ts` **in the disposable API only**. Keep `released.json` unchanged and rerun the comparison.

```sh
node "$cli" backend export "$api" --target typescript --previous released.json --react --json
```

Expect exit status 1 and a `breakingChanges` entry naming `orders`, the affected operations and the reason `Field contract changed: note`. Stop publication even if the candidate files were generated. Check the process status as well as the JSON report. Compilation or baseline errors must also fail the release.

Review removed operations, route or policy changes, stricter inputs and changes to field visibility. Newly exposed fields can also break deployed clients because their decoders reject unknown row keys. For an intentional break, keep the old API available on its existing origin, publish a separately versioned client for a compatible new deployment, and migrate consumers in stages. Record the approved contract for the new release line after review and testing. Retire the old endpoint only after its clients have moved.
