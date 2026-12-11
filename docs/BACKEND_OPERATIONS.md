# Backend operations

The selected operations in a resource declaration define the HTTP contract. A list returns `{ data: [...], page: { limit, offset, hasMore } }`. Reading one record, creating or updating it, and running a custom record action return `{ data: record }`. Create returns 201. Delete returns 204. Requests with invalid values return 400, denied operations return 403, and out-of-scope or missing records return 404. A conflicting constraint or state transition returns 409.

List requests accept equality filters as `filter.<field>`, a sortable field with an optional leading minus for descending order, and a limit from 1 to 100 with a nonnegative offset. Filters and sort fields require both declared capability and read permission. Project policies resolve an authenticated actor into a record scope and optional lists of readable and writable fields. Every operation requires a bound policy, including direct service calls. A custom action runs inside the transaction after its record has been authorized and locked. Its business logic owns input validation and the state transition.

Run `pnpm srijika backend serve apps/api` after applying migrations. The app supplies `srijika.server.ts`, whose default export has an `authenticate(request)` function, a `policies` registry and an `actions` registry keyed by `resource.operation`. For a read-only resource, a policy can return `{ where: { customer: actor.customer } }` after validating the user's identity, or `false` to deny the operation. Keep secrets in the server process. Supply complete role and field rules for the application's own identities.

The runtime reuses a local PGlite connection or checks out a PostgreSQL connection from a pool per operation. Hono maps HTTP to the same execution interface used for direct calls. A custom action receives its locked row, input, actor and transaction connection. Return its updated record for the normal field projection. Use server-owned columns for state controlled by these actions. External side effects belong after commit, with an idempotent delivery record when required.

## TypeScript server bindings

New service workspaces include strict TypeScript bindings and a type check in the API build. For an existing project, install `@srijika/cli@0.9.1` in the API package, use ESM (`"type": "module"`), and rename the bindings file to `srijika.server.ts`. The CLI checks this file first. Only when it is absent does the CLI load `srijika.server.mjs`. A broken TypeScript file stops startup.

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
        actor: await bindings.authenticate(request),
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

Use the [Hono implementation](https://github.com/bestmaa/srijika-studio/blob/v0.8.0/packages/developer-engine/src/backend/http.ts) as the reference for request mapping, error responses, admin routes and database shutdown.
