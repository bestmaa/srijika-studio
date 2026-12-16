# Switch from Hono to Node HTTP

Hono is the default for `srijika backend serve`. This standalone TypeScript project uses Node's `node:http` for the listener. Both hosts use the same [adapter dispatcher](../../docs/BACKEND_ADAPTERS.md), API directory and server bindings. You can keep one Orders client and one URL.

## Install the source build

The published CLI 0.11.0 predates the runtime adapter. Build and pack this checkout, even if the local version number still matches the registry. Start at the repository root with [workspace dependencies installed](../../docs/DEVELOPMENT.md), Node.js 22.23.4 or newer and pnpm 11.18.0. Use one Bash shell for the whole example.

```sh
pnpm cli:build
demo="$(mktemp -d)"
cp examples/node-http/*.ts examples/node-http/package.json examples/node-http/tsconfig.json "$demo/"
(cd packages/cli && npm pack --offline --ignore-scripts --pack-destination "$demo")
cd "$demo"
mv srijika-cli-*.tgz srijika-cli.tgz
npm install --ignore-scripts
npm run typecheck
```

## Use an existing API

Keep the API dependencies installed and supply the same server environment, including database access and any configured gateway credentials. Verify the [migration state](../../docs/BACKEND_DATABASE_SETUP.md) first. Stop the old listener and use its port. Replace the sample path with your trusted API directory.

```sh
./node_modules/.bin/srijika backend setup /path/to/apps/api --verify
npm start -- /path/to/apps/api 3000
```

The server binds to `127.0.0.1` on port 3000 by default. Pass `0` for a free port during tests. Keep the external origin and API proxy unchanged when switching hosts. For session-based access behind a proxy, set `SRIJIKA_ORIGIN` to the trusted browser origin. To switch back, stop this process and run `srijika backend serve` against the same directory and port.

## Compare both hosts on a new SQLite database

For a self-contained test use a free loopback port 3000. From the temporary directory create an API-only workspace and review its generated SQL in `shop/apps/api/migrations/srijika`.

```sh
./node_modules/.bin/srijika backend workspace create shop --database sqlite
./node_modules/.bin/srijika backend migrate plan shop/apps/api
```

Apply the migration to the new database. Generate a temporary read credential and keep it in this shell. Keep credentials out of client bundles, logs and source control.

```sh
./node_modules/.bin/srijika backend migrate apply shop/apps/api
./node_modules/.bin/srijika backend setup shop/apps/api --verify
export ORDERS_READ_TOKEN="$(node -p 'crypto.randomUUID()')"
```

Save this as `client.ts` beside `server.ts`. It imports the client generated with the workspace. The reader must see an empty list and receive HTTP 403 on a write.

```ts
import assert from 'node:assert/strict';
import { createClient } from './shop/packages/api-client/client.mjs';

const api = createClient({
  baseUrl: 'http://127.0.0.1:3000',
  headers: { authorization: 'Bearer ' + process.env['ORDERS_READ_TOKEN'] },
});
const { data, page } = await api.orders.list({ query: { limit: 1 } });
assert.deepEqual(data, []);
assert.equal(page.limit, 1);
await assert.rejects(api.orders.create({ input: { note: 'denied' } }), { status: 403 });
console.log('Reader can list orders and cannot create them.');
```

Start Hono in the background.

```sh
npm run typecheck
HOST=127.0.0.1 ./node_modules/.bin/srijika backend serve shop/apps/api --port 3000 &
listener=$!
```

Once the API is listening, run the client. Stop Hono and wait for it to exit before reusing the port.

```sh
node client.ts
kill -TERM "$listener"
wait "$listener"
node server.ts shop/apps/api 3000 &
listener=$!
```

When the Node server prints its address, run the same client again. Expect the same confirmation from both runs.

```sh
node client.ts
kill -TERM "$listener"
wait "$listener"
unset ORDERS_READ_TOKEN
```

## What the binding changes

- [server.ts](server.ts) loads `srijika.server.ts` with `loadRuntimeBindings` and passes those bindings to `startBackendAdapter` from `@srijika/cli/adapter`. Keep resource declarations, operations, policies, route grants and direct service calls unchanged.
- [host.ts](host.ts) declares session and gateway support. Existing bindings opt in to [module and admin APIs](../../docs/BACKEND_ADAPTERS.md#keep-protected-apis-on-the-same-dispatcher). The admin frontend runs separately.
- [request.ts](request.ts) translates incoming requests and [body.ts](body.ts) limits bodies to 1 MiB. [response.ts](response.ts) preserves status, headers and separate cookies. [exchange.ts](exchange.ts) signals cancellation on disconnect.
- SIGINT or SIGTERM initiates shutdown through the adapter handle. [listener.ts](listener.ts) stops accepting connections and closes any remaining sockets after two seconds.

From the source checkout run the [adapter tests](../../docs/BACKEND_ADAPTER_TESTS.md#compare-the-two-http-hosts) and [Orders checks](../../docs/BACKEND_ORDERS_COMPATIBILITY.md) to exercise both hosts with broader fixtures.
