# Create a service workspace

Build the CLI from this branch using `pnpm cli:build`. The following commands assume the resulting `srijika` executable is on your path. Use `pnpm srijika` from the repository root to run it directly.

```sh
srijika backend workspace create shop --database pglite --apps admin,storefront,seller
srijika workspace inspect shop
srijika workspace check shop
```

Omit `--apps` to create an API-only service. In an interactive terminal setup asks which database to use. The default is a local PGlite data directory. Choose `--database postgres` to use a provisioned server. Both use the same schema and API. Follow the [database guide](BACKEND_DATABASE_SETUP.md) to migrate records to PostgreSQL later.

```text
shop/
  apps/api/              # resource declarations, policy bindings, database selection
  apps/admin/            # optional Next.js app at /admin
  apps/storefront/       # optional Next.js app at /
  apps/seller/           # optional Next.js app at /seller
  packages/api-client/   # public contract, OpenAPI document and typed HTTP client
  srijika.workspace.json
  pnpm-workspace.yaml
```

## Run the service and a frontend

From `shop`, run `pnpm install`. Set distinct development secrets for `ORDERS_READ_TOKEN` and `ORDERS_EDIT_TOKEN` in the API environment. The sample policy grants the first token read access and the second token write access. Use a deployment identity provider for end-user sessions. Keep these variables on the server.

```sh
srijika backend migrate plan apps/api
srijika backend migrate apply apps/api
srijika backend serve apps/api --port 3000
```

In another terminal, set `API_ORIGIN=http://127.0.0.1:3000` and the read token, then run `pnpm --filter seller dev --port 3001`. Open `http://localhost:3001/seller`. Each Next.js app has its own build target, for example `pnpm --filter seller build`. The API's build target checks its source with the CLI.

For one origin, configure the ingress to preserve paths and route `/api/*` to the API, `/seller/*` to the seller deployment and `/admin/*` to the admin deployment. Send other paths to the storefront. To deploy the seller dashboard at the root of a separate hostname, update its host and mount in the manifest, set its Next.js `basePath` to an empty string and rebuild. On a separate frontend service, set the server-side `API_ORIGIN` to the reachable backend origin. An external application can consume the [public API contract](BACKEND_PUBLIC_API.md) directly.

## Add an app

Run `srijika backend workspace add shop --app support` to create `apps/support`. The CLI checks the new ID and mount and refuses to overwrite an existing destination. Frontends import the shared client as `@workspace/api-client`. Workspace checks resolve relative imports inside each app and detect direct dependencies on sibling apps. After a schema change, run `srijika backend export apps/api`, review compatibility and copy the four exported files into `packages/api-client` before rebuilding consumers.
