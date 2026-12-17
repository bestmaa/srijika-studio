# Keep your router or build an adapter

Choose **architecture-only** to check files in an existing service. The service keeps its routes, validation and database code. Choose a **managed or hybrid** API with a custom host to keep the router and use Srijika operations and policies. This walkthrough tries both paths with the same TypeScript router. The CLI has no starter named `radix3`.

[Install the candidate](BACKEND_PATHS.md#install-the-candidate) first. Keep the same Bash shell, with `$work` pointing to that temporary project and `$cli` to its installed CLI script. The project supplies `radix3@1.1.2`, TypeScript 6.0.3 and Node types. Use Node.js 22.23.4 or newer. The registry release 0.11.0 predates these CLI options and runtime adapter exports. The local archive can have the same version string.

## Check an independent service

Create a package under the temporary project. You can also [check your own backend in place](BACKEND_ARCHITECTURE_ONLY.md).

```sh
mkdir -p "$work/adapter/src/shared/router" "$work/adapter/src/features/orders/operations/quote"
cd "$work/adapter"
printf '%s\n' '{"name":"orders-router","private":true,"type":"module"}' > package.json
```

Save `src/shared/router/index.ts`. This shared entry contains all the library-specific calls. A route key includes the HTTP method so GET and POST can use the same path.

```ts
import { createRouter } from 'radix3';

type Handler = (request: Request) => Promise<Response>;

export function router() {
  const tree = createRouter<{ run: Handler }>({ strictTrailingSlash: true });
  function on(method: string, path: string, run: Handler) {
    tree.insert('/' + method + path, { run });
  }
  async function request(req: Request) {
    const key = '/' + req.method + new URL(req.url).pathname;
    const run = tree.lookup(key)?.run;
    return run ? run(req) : Response.json({ error: 'Route not found.' }, { status: 404 });
  }
  return { on, request };
}
```

Save `src/features/orders/operations/quote/handler.ts`. Orders owns this calculation.

```ts
export async function quote(request: Request) {
  const units = new URL(request.url).searchParams.get('units') ?? '';
  if (!/^[1-9][0-9]?$/u.test(units)) return new Response(null, { status: 400 });
  return Response.json({ total_cents: Number(units) * 1250 });
}
```

Save `src/features/orders/public.ts`. The package entry point can now mount the feature.

```ts
export { quote } from './operations/quote/handler.ts';
```

Save `try.ts` in the package root. This example calls a Fetch handler in memory, so it needs no listener or network.

```ts
import assert from 'node:assert/strict';
import { quote } from './src/features/orders/public.ts';
import { router } from './src/shared/router/index.ts';

const app = router();
app.on('GET', '/orders/quote', quote);
const response = await app.request(new Request('https://orders.example/orders/quote?units=2'));
assert.equal(response.status, 200);
assert.equal(await response.text(), '{"total_cents":2500}');
console.log('Quote verified');
```

Run the ownership check and the application separately.

```sh
node "$cli" backend check . --architecture-only --target typescript --json
node try.ts
```

Expect four files, an empty `diagnostics` array and `Quote verified`. Find `src/features/orders/operations/quote` in the handler's `owner.root`. The checker runs offline and reads saved source. Only the application imports the router at runtime.

Keep each handwritten file within **28 meaningful lines**. Blank and comment-only lines are free. A closing brace counts. The 29th meaningful line produces `backend/line-limit`. Extract a private helper beside the handler. Another feature importing that helper directly produces `backend/import`. Put genuinely reusable logic in its own `src/shared/<name>/index.ts` and keep its internal files private. See [analyzer rules](BACKEND_ANALYZERS.md) for language-specific public entries.

## Route managed operations through the same library

The following files form a separate host and its test. Keep them in the same directory as `try.ts`. This host exposes declared resource operations. It does not mount an admin page, module endpoints or the independent quote handler.

Save `adapter.ts`. The dispatcher receives the original Request, including its query, headers, cookies, body and cancellation signal.

```ts
import { adapterVersion, type AdapterContext, type BackendAdapter } from '@srijika/cli/adapter';
import { router } from './src/shared/router/index.ts';

export function makeHost() {
  let handle: AdapterContext['dispatch'] | undefined;
  const adapter: BackendAdapter = {
    version: adapterVersion,
    capabilities: ['sessions'],
    async start(context) {
      const app = router();
      for (const route of context.routes)
        app.on(route.method, route.path, (request) => context.dispatch(request));
      handle = app.request;
    },
    async close() {
      handle = undefined;
    },
  };
  async function request(req: Request) {
    return handle ? handle(req) : new Response(null, { status: 503 });
  }
  return { adapter, request };
}
```

Save `check.ts`. This exercises the real router with a temporary SQLite fixture, including a revoked session.

```ts
import assert from 'node:assert/strict';
import { runAdapterConformance } from '@srijika/cli/adapter-test';
import { makeHost } from './adapter.ts';

const report = await runAdapterConformance(makeHost(), { required: ['sessions'] });
console.log(JSON.stringify(report));
assert.equal(report.contractVersion, 1);
assert.equal(report.ok, true);
```

Type-check the two entry points and run the checks from the package root.

```sh
node "$work/node_modules/typescript/bin/tsc" --noEmit --strict --noUncheckedIndexedAccess \
  --exactOptionalPropertyTypes --module NodeNext --target ES2023 --types node \
  --allowImportingTsExtensions try.ts check.ts
node "$cli" backend check . --architecture-only --target typescript --json
node check.ts
```

The checker now covers six files. The adapter report should show `contractVersion: 1`, `ok: true`, eight passing core cases and a passing `sessions` case. Storage, cache, queues and gateways remain `unsupported`. Only advertise a capability you can test. The [conformance guide](BACKEND_ADAPTER_TESTS.md) covers provider probes and failure reports.

## Connect your application

For a trusted managed API, create one instance with `const host = makeHost()`. Load [your runtime bindings](BACKEND_OPERATIONS.md) and call [`const service = await startBackendAdapter(root, bindings, host.adapter)`](BACKEND_ADAPTERS.md). Forward incoming requests to `host.request(request)`. Preserve the response status, headers and body. Stop accepting requests and await `service.close()` on shutdown. Configure the session provider and policies in the bindings. The adapter forwards credentials and the runtime decides access. To expose a handwritten quote as a managed operation, register it as a [target-specific action](BACKEND_BINDINGS.md) with typed inputs and a policy.

For a third-party package, export the host factory, declare the supported CLI version as a peer dependency and run the suite against the installed package before publishing. Install the router and the compatible Srijika runtime in the deployed Node service. TypeScript and the conformance harness are development tools. The [Node listener example](../examples/node-http/README.md) shows the HTTP boundary. The repository's [packed consumer check](../packages/cli/test/adapter-external.mts) covers that listener and a real service with migrations.

A native host uses its own language's dispatch interface. Follow the [Go router](BACKEND_GO_HTTP.md) or [Rust router](BACKEND_RUST_HTTP.md) guide to plug in a library there. Reuse the resource contract, port handwritten actions and compare [Orders behavior](BACKEND_ORDERS_COMPATIBILITY.md) with the previous deployment before switching traffic.
