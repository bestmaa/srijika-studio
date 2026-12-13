# Backend operations

The selected operations in a resource declaration define the HTTP contract. A list returns `{ data: [...], page: { limit, offset, hasMore } }`. Reading one record, creating or updating it, and running a custom record action return `{ data: record }`. Create returns 201. Delete returns 204. Requests with invalid values return 400, denied operations return 403, and out-of-scope or missing records return 404. A conflicting constraint or state transition returns 409.

List requests accept equality filters as `filter.<field>`, a sortable field with an optional leading minus for descending order, and a limit from 1 to 100 with a nonnegative offset. Filters and sort fields require both declared capability and read permission. Project policies resolve an authenticated actor into a record scope and optional lists of readable and writable fields. Every operation requires a bound policy, including direct service calls. A custom action runs inside the transaction after its record has been authorized and locked. Its business logic owns input validation and the state transition.

Run `pnpm srijika backend serve apps/api` after applying migrations. The app supplies `srijika.server.ts`, whose default export has an `authenticate(request)` function, a `policies` registry and an `actions` registry keyed by `resource.operation`. For a read-only resource, a policy can return `{ where: { customer: actor.customer } }` after validating the user's identity, or `false` to deny the operation. Keep secrets in the server process. Supply complete role and field rules for the application's own identities.

The runtime reuses a local PGlite connection or checks out a PostgreSQL connection from a pool per operation. Hono maps HTTP to the same execution interface used for direct calls. A custom action receives its locked row, input, actor and transaction connection. Return its updated record for the normal field projection. Use server-owned columns for state controlled by these actions. External side effects belong after commit, with an idempotent delivery record when required.

## Apply role grants to a route

In a new workspace with `--apps admin`, the [owner](BACKEND_ADMIN.md) can grant access by HTTP method and declared path in **Team access**. For example, `GET /api/orders` allows a list request. Viewing one record needs `GET /api/orders/:id`. Editing requires `PATCH /api/orders/:id`. Entering the admin is a separate grant. The route check runs before the operation policy, so the policy can still restrict rows and fields.

The generated service resolves a service credential with `authenticate`, then falls back to the database-backed `sessionActor` when there is no service identity. Custom providers must return an identity the configured `routeAccess` and `admin.allow` functions can verify. Keep the module router's identity aligned with the application identity. Never use a role or owner flag from the request body. If your provider owns account recovery, remove unused local login and recovery handlers.

### Include a custom URL in the role editor

A declared resource action appears alongside the generated CRUD routes. For a separate handler you maintain yourself, register its method, path and unique permission code in the generated `apps/api/srijika.server.ts`. Define these constants after the existing imports, then use the shorthand property `modules,` in the default export in place of the original `modules: createModules(...)` line.

```ts
const summary = { method: 'GET', path: '/api/summary', code: 'GET /api/summary' };
const modules = createModules({ access: { installation, clear, routes: [summary] } });
```

The route editor now lists `GET /api/summary`. Register the actual handler in your HTTP adapter. Resolve the actor on each request and enforce the grant **before** computing a result. For example, a handler can wrap your own `readSummary` function as follows.

```ts
async function summaryResponse(request: Request) {
  const actor = await service.authenticate(request);
  if (!permitted(actor, summary.code)) return new Response(null, { status: 403 });
  return Response.json(await readSummary(actor));
}
```

Use the same `permitted` helper as the generated server, imported from `src/shared/access.ts`. Mount this handler only for the declared method and path. Keep tenant, row and field checks in your data access code. Registering a permission alone neither mounts a URL nor protects an existing handler.

## TypeScript server bindings

New service workspaces include strict TypeScript bindings and a type check in the API build. For an existing project, install `@srijika/cli@0.11.0` in the API package, use ESM (`"type": "module"`), and rename the bindings file to `srijika.server.ts`. The CLI checks this file first. Only when it is absent does the CLI load `srijika.server.mjs`. A broken TypeScript file stops startup.

The following minimal example is for a custom API-only service. In a built-in admin workspace retain the generated module, session, route and admin bindings.

```ts
import type { RuntimeBindings } from '@srijika/cli/backend';

export default {
  authenticate(request) {
    const key = process.env.ORDERS_READ_TOKEN;
    return key && request.headers.get('authorization') === 'Bearer ' + key ? 'reader' : null;
  },
  policies: {
    reader: ({ actor }) => (actor === 'reader' ? {} : false),
    editor: () => false,
  },
} satisfies RuntimeBindings;
```

The example permits authenticated reads and denies edits. Use Node 22.23.4 or later for development. On Node 22.13–22.17 use `NODE_OPTIONS=--experimental-strip-types`. Use erasable syntax, explicit file extensions for relative imports and type-only imports for declarations. Node strips types when loading the file. Run `pnpm --dir apps/api build` to check the generated API before serving.

## Write a custom HTTP adapter

The CLI's `backend serve` uses Hono on Node.js. To make an existing Express or Fastify server the API host, you can implement an adapter in a source checkout of Srijika. The shared service is exported from the private `@srijika/developer-engine` workspace package. Standalone applications can call the running API over HTTP. To share a typed client with those applications, [export it from your Srijika workspace](BACKEND_PUBLIC_API.md).

Apply the workspace migrations before starting your server. Load the API project's compiled model using `inspectBackend(apiRoot)` and its runtime bindings from `srijika.server.ts`. Create one service with `createBackendService(apiRoot, model, bindings)` and close it when the server shuts down. The service handles CRUD, database transactions, field access, policies and custom actions.

This example connects the generated Orders list to a handler that receives a standard Fetch `Request`. Place this code in a package in the Srijika checkout and add `"@srijika/developer-engine": "workspace:*"` to its dependencies. The workspace package exports TypeScript source. Run the server with a TypeScript-aware loader such as `tsx` or bundle the workspace package into the server build. With `tsx` installed in your server package, run `pnpm exec tsx ./server.ts` from that package.

```ts
import {
  createBackendService,
  inspectBackend,
  type RuntimeBindings,
} from '@srijika/developer-engine';

export async function connectOrders(apiRoot: string, bindings: RuntimeBindings) {
  const { model } = await inspectBackend(apiRoot);
  if (!model) throw new Error('Run srijika backend check and fix the diagnostics.');
  const service = await createBackendService(apiRoot, model, bindings);

  return {
    async list(request: Request) {
      return service.execute({
        resource: 'orders',
        operation: 'list',
        actor: await service.authenticate(request),
        query: new URL(request.url).searchParams,
        signal: request.signal,
      });
    },
    close: service.close,
  };
}
```

Register the list handler on `GET /api/orders`. Convert the framework's request to a Fetch `Request` with its URL, headers and cancellation signal so the configured authentication can resolve the actor. Send the result as JSON with status 200. When the service throws `OperationError`, use its status and public message. Return a generic 500 for unexpected errors.

To mount every declared operation, register each resource operation's HTTP method and path from the compiled model. Pass the route ID, validated JSON body and query parameters to `service.execute` as applicable. Match the published response shapes and status codes, including 201 for create and 204 with an empty body for delete. Apply a request body limit and use the core's policies for field and record access. For the generated admin, wire its capability and graph routes with the same authentication and permissions.

Use the [Hono implementation](https://github.com/bestmaa/srijika-studio/blob/v0.11.0/packages/developer-engine/src/backend/http.ts) as the reference for request mapping, error responses, admin routes and database shutdown.
