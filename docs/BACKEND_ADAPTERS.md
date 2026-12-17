# Connect a custom HTTP host to Srijika

`srijika backend serve` uses Hono by default. A custom host can use the same dispatcher through the public adapter interface. The host owns the listener and translates requests. Srijika resolves the caller, runs policies and executes operations. Existing direct service calls still work without HTTP.

To replace the listener while keeping your API directory, credentials, permissions and [exported client](BACKEND_PUBLIC_API.md), follow the [Node HTTP example](../examples/node-http/README.md). It runs the same client against both hosts at one URL. The shorter example below works entirely in memory at the HTTP layer.

For managed operations and admin capabilities, `authenticate` handles an explicit `Authorization` header. An unrecognized value cannot fall back to the browser cookie. The service consults `sessionActor` only when the header is absent and the provider returned no principal. Put any custom header authentication in `authenticate`.

## Choose a compatible package

| Package or target              | What you can use                                                                                                                                                                                                |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Baseline `@srijika/cli@0.11.0` | Type-only server bindings at `@srijika/cli/backend`. Use `backend serve` for the supplied host.                                                                                                                 |
| `@srijika/cli@0.12.0`          | Runtime entry point `@srijika/cli/adapter`, including `loadRuntimeBindings`, `startBackendAdapter`, `adapterVersion` and the adapter types. [Install the matching CLI](BACKEND_PATHS.md#install-the-candidate). |
| Rust and Go                    | CLI 0.12.0 includes [native project options](BACKEND_SELECTION.md#choose-an-adapter). The TypeScript package exports apply to TypeScript hosts.                                                                 |
| Python                         | The mapping below describes a future binding. Project creation does not offer a Python target.                                                                                                                  |

Adapter version, package version and [backend IR version](BACKEND_IR.md) are independent. An adapter targets one supported interface version. Reject incompatible versions before opening a listener. Before publishing, run the [adapter conformance suite](BACKEND_ADAPTER_TESTS.md) against the packaged consumer with the capabilities you intend to advertise.

## Try a standalone adapter

Use Node.js 22.23.4 or newer and pnpm 11.18.0. Start in a checkout with [workspace dependencies installed](DEVELOPMENT.md). The following commands pack the CLI and create an independent project in a temporary directory.

```sh
pnpm cli:build
demo="$(mktemp -d)"
(cd packages/cli && npm pack --offline --ignore-scripts --pack-destination "$demo")
cd "$demo"
printf '%s\n' '{"name":"orders-host","private":true,"type":"module","packageManager":"pnpm@11.18.0"}' > package.json
pnpm add ./srijika-cli-*.tgz
pnpm add -D typescript@6.0.3 @types/node@22.19.21
pnpm exec srijika backend workspace create shop --database sqlite
pnpm exec srijika backend migrate plan shop/apps/api
```

The local archive can share a version number with an older registry build. Keep the file dependency for this example. Review the generated SQL in `shop/apps/api/migrations/srijika`, then apply it to the new [local database](BACKEND_DATABASE_SETUP.md).

```sh
pnpm exec srijika backend migrate apply shop/apps/api
```

Save this as `host.ts` beside the temporary project's `package.json`. It connects an in-process Fetch handler without opening a network port.

```ts
import { adapterVersion, type AdapterContext, type BackendAdapter } from '@srijika/cli/adapter';

export const host: { dispatch?: AdapterContext['dispatch'] } = {};
export const adapter: BackendAdapter = {
  version: adapterVersion,
  capabilities: [],
  async start(context) {
    host.dispatch = context.dispatch;
  },
  async close() {
    delete host.dispatch;
  },
};
```

Save this as `demo.ts` in the same directory. The random token lasts for this demonstration only.

```ts
import { startBackendAdapter } from '@srijika/cli/adapter';
import type { RuntimeBindings } from '@srijika/cli/backend';
import { adapter, host } from './host.ts';

const credential = 'Bearer ' + crypto.randomUUID();
const bindings: RuntimeBindings = {
  authenticate: (request) =>
    request.headers.get('authorization') === credential ? 'reader' : null,
  policies: { reader: ({ actor }) => (actor === 'reader' ? {} : false), editor: () => false },
};
const running = await startBackendAdapter('shop/apps/api', bindings, adapter);
try {
  if (!host.dispatch) throw new Error('Handler unavailable');
  for (const authorization of ['', credential]) {
    const request = new Request('https://example.test/api/orders', { headers: { authorization } });
    const response = await host.dispatch(request);
    console.log(response.status, await response.text());
  }
} finally {
  await running.close();
}
```

Type-check and run the example in the same directory.

```sh
pnpm exec tsc --noEmit --allowImportingTsExtensions --strict --module nodenext --target es2023 --types node demo.ts
node demo.ts
```

The first request returns 403. The authenticated request returns 200 with an empty list and pagination metadata. For an existing service, import `loadRuntimeBindings` alongside `startBackendAdapter`. Use `const bindings = await loadRuntimeBindings(root)` to load its [server file](BACKEND_OPERATIONS.md#typescript-server-bindings) from the API directory. The loader executes project code. Only use trusted projects.

## Mount the declared routes

Implement `start(context)` and `close()` on a `BackendAdapter`. Call `startBackendAdapter(root, bindings, adapter, options)` once per service. The optional fourth argument accepts `required` and an `AbortSignal` in `signal`.

The [binding manifest](BACKEND_BINDINGS.md) can add managed aliases or record independently hosted routes. Forward managed aliases unchanged so the dispatcher can check their grants. External routes need their own handler and access checks.

1. Forward the API prefix to `context.dispatch` once. If your router needs individual registrations, use `context.routes` for resource operations and forward the optional paths below separately. Each resource entry provides a method, path, resource, operation name and success status. Translate `:id` to your router's parameter syntax while preserving the original template for grant checks.
2. Construct a Fetch `Request` with the URL, query, method, headers, body and cancellation signal. Preserve `Authorization`, `Cookie` and `Origin`. For resource operations the dispatcher uses `authenticate`, falls back to `sessionActor` when configured, checks route grants and applies the named policy. Never accept the caller's role from a request body.
3. Forward the `Response` status, headers and body, including each `Set-Cookie` header separately, cache restrictions and an empty body on 204. Bound request buffering to 1 MiB, including streamed bodies. Oversized requests return 413. Resource writes using POST or PATCH require `application/json` (415 for the wrong type, 400 for malformed JSON). Unmatched operations return 404 and unexpected failures return a generic 500.

## Keep protected APIs on the same dispatcher

The existing bindings opt in to these endpoints on both hosts. Forward them through the dispatcher so a host change preserves the application's access checks.

| Path                           | Binding and access                                                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `/api/_modules/*`              | `modules` handles the request with its own authentication and permission rules. Keep the generated session and owner setup logic together. |
| `GET /api/_admin/capabilities` | `admin.allow` must admit the authenticated actor. Resource and record permissions still apply.                                             |
| `GET /api/_admin/graph`        | Requires admin admission and `admin.graphApps` authorization for the requested view.                                                       |

Without the corresponding binding, the endpoint returns 404. In a generated managed workspace, `SRIJIKA_ADMIN_ENABLED=false` disables the admin APIs while leaving the module binding in place. The [admin frontend](BACKEND_ADMIN.md) remains a separate app. A custom URL outside these routes needs its [own handler and access checks](BACKEND_OPERATIONS.md#include-a-custom-url-in-the-role-editor).

Keep the frontend's API proxy on the same public origin. When that origin differs from the listener's internal address, set `SRIJIKA_ORIGIN` on the API process to the trusted browser origin, including the scheme and any non-default port, without a trailing slash. A mismatched `Origin` on a cookie-backed resource write returns 403. Preserve secure cookie attributes across the proxy.

## Declare capabilities

List the capabilities the adapter actually supports in `adapter.capabilities`. Use `options.required` to request features the application depends on. Missing required capabilities prevent startup. A capability declaration does not install a provider.

| Capability | When to declare it                                                                                                     |
| ---------- | ---------------------------------------------------------------------------------------------------------------------- |
| `sessions` | Required when `bindings.sessionActor` resolves an identity from session state. Preserve cookies.                       |
| `gateways` | Required for declared [external services or workers](BACKEND_GATEWAYS.md). Configure the matching deployment bindings. |
| `storage`  | The application needs the host's file storage integration.                                                             |
| `queues`   | The host supports background delivery.                                                                                 |
| `cache`    | The host supplies caching with appropriate access boundaries.                                                          |

## Handle transactions and shutdown

Resource operations already have a transaction. For a **trusted server hook** use `context.transaction(async (db) => { ... }, signal)`. This gives direct database access outside resource policy checks. Never expose it as a general query endpoint.

Use only the supplied `db` inside that callback. Await every query and let errors propagate. The handle expires when the callback settles. Avoid nested transactions or calling `dispatch` from the callback because local drivers serialize work on a single connection. Success commits. A thrown error or cancellation observed before commit rolls back.

Pass request cancellation through to dispatch and watch `context.signal` even during startup. An aborted request can reject with `AbortError`. If `start` throws, the runtime calls the adapter's `close` to release partially acquired resources. During normal shutdown, await the returned handle's `close()`. It signals cancellation, invokes adapter cleanup and waits for in-flight work before closing the service. Cancellation cannot reverse a committed change or a remote side effect.

## Map the behavior to another language

A native binding implements the same version 1 contract. The signatures below describe behavior in language-neutral terms. A host can use synchronous calls, futures or coroutines as long as it preserves the ordering and cancellation rules.

```text
Host.version                                      -> 1
Host.capabilities                                 -> set of capability names
Host.start(Context)                               -> ready or failure
Host.close()                                      -> released or failure
Context.routes                                    -> sequence of Route
Context.signal                                    -> shutdown notification
Context.dispatch(Request, Cancellation)           -> Response or cancelled
Context.transaction(Work<T>, Cancellation)        -> T or failure
Work<T>(Transaction)                              -> T or failure
Transaction.query(statement, parameters)          -> rows or failure
Bindings.authenticate(Request)                    -> trusted identity or anonymous
Bindings.policy(identity, operation, input)       -> allowed scope or denied
```

- Build each route from the resource ID, operation name, method, path and success status in [IR v1](BACKEND_IR.md). Preserve repeated query parameters, headers, raw body bytes and request cancellation. Do not take an identity from a submitted payload.
- Validate the version, required capabilities, named policies and actions before entering `start`. Authenticate, apply route access, evaluate the operation policy, execute within its record and field scope, and return only projected data. An absent required binding is a startup error. A denied operation returns 403 without a mutation.
- The response contains status, headers and body. Match the IR error statuses and JSON error envelope. A successful delete has status 204 and no body. Unexpected failures use a generic 500 without raw driver messages.
- Keep the transaction handle local to the callback. Roll back on failure or cancellation before commit. Close a partially started host and drain pending work before releasing the database. Keep transport and driver types within the binding.

| Target | Equivalent implementation approach                                                                  |
| ------ | --------------------------------------------------------------------------------------------------- |
| Rust   | Use a trait for the host, a scoped transaction borrow and a cancellation signal for pending work.   |
| Go     | Use a host interface, pass request context through dispatch and roll back on error or cancellation. |
| Python | Use a typed protocol with explicit sync or async bindings and a transaction context manager.        |

These are design mappings for adapter authors. The executable example above exercises the TypeScript interface.
