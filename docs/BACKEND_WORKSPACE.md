# Create a service workspace

This walkthrough uses the default TypeScript and Hono service. For Rust, Go, a custom router or a project without a managed API, see [Choose a backend during setup](BACKEND_SELECTION.md).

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

The example includes an admin. Its generated API already includes account, role and audit modules. From `shop`, install dependencies and review the first migration before applying it.

```sh
pnpm install
pnpm --filter api exec srijika backend migrate plan
# Review the proposed SQL in apps/api/migrations/srijika.
pnpm --filter api exec srijika backend migrate apply
pnpm --filter api dev
```

From a second terminal in `shop`, run `pnpm --filter admin dev --port 3001`. Open `http://localhost:3001/admin` and [create the first owner](BACKEND_ADMIN.md) using the private installation code on the API machine. No token or password environment variable is needed for this login. Later, an owner can grant roles access to specific API operations and the panel separately.

For the sample seller or storefront, set the same private `ORDERS_READ_TOKEN` on the API and the dashboard server and restart them. The built-in starter limits this service credential to listing orders. Keep it out of browser code. Set `API_ORIGIN` to the API origin on the dashboard if it differs from `http://127.0.0.1:3000`. Run `pnpm --filter seller dev --port 3002` and open `http://localhost:3002/seller`. Each Next.js app has its own build target, for example `pnpm --filter seller build`. The API's build target checks its source with the CLI.

To start with the editable bearer-token example, add `--auth custom` when creating the workspace. To leave out the panel, omit `admin` from the app list. You can also set `SRIJIKA_ADMIN_ENABLED=false` on both the admin and API to disable a deployed panel without removing its source.

Adding an admin later with `srijika backend workspace add shop --app admin` preserves the existing API. This generates the custom panel template. To introduce managed accounts in that workspace, follow the [upgrade checklist](BACKEND_ADMIN.md#upgrade-a-customized-admin).

For one origin, configure the ingress to preserve paths and route `/api/*` to the API, `/seller/*` to the seller deployment and `/admin/*` to the admin deployment. Send other paths to the storefront. To deploy the seller dashboard at the root of a separate hostname, update its host and mount in the manifest, set its Next.js `basePath` to an empty string and rebuild. On a separate frontend service, set the server-side `API_ORIGIN` to the reachable backend origin. An external application can consume the [public API contract](BACKEND_PUBLIC_API.md) directly.

## Add an app

Run `srijika backend workspace add shop --app support` to create `apps/support`. The CLI checks the new ID and mount and refuses to overwrite an existing destination. Frontends import the shared client as `@workspace/api-client`. Workspace checks resolve relative imports inside each app and detect direct dependencies on sibling apps. After a schema change, [compare the export with the released contract](BACKEND_PUBLIC_API.md#export-and-compare) and copy the listed public files into `packages/api-client` before rebuilding consumers.
