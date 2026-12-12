# Operate a resource from the admin

Create a [service workspace](BACKEND_WORKSPACE.md) with `--apps admin`. Plan and apply the [database migration](BACKEND_DATABASE_SETUP.md) before starting the API. The admin runs in its own Next.js process under `apps/admin`. Frontends written outside the workspace use the same [operation contract](BACKEND_PUBLIC_API.md).

## Enable a deployment

1. Set `SRIJIKA_ADMIN_ENABLED=true` on the admin and API processes. Set `SRIJIKA_ADMIN_HOST` on the admin process to the exact expected HTTP Host header, including a development port. At the ingress, preserve the original Host and send the reserved mount and its descendants to the admin. Reserve that prefix even when disabling the admin.
2. Set `API_ORIGIN` on the admin to the backend origin. The starter accepts `ORDERS_READ_TOKEN` and `ORDERS_EDIT_TOKEN` in the API environment. Give them distinct values. On the admin sign-in page, enter the appropriate token. The server stores the session in an HTTP-only, same-site cookie scoped to the mount. Production cookies require HTTPS. A deployment can supply its own per-user identity through a trusted authenticating proxy and the API's `authenticate` binding. The proxy controls sign-out for proxy-supplied identities.
3. Run `pnpm --filter admin dev --port 3001` from the workspace root. With the host set to `localhost:3001`, visit `http://localhost:3001/admin`. The API defaults to port 3000. For production run the app's build and start scripts.
4. To change the mount, edit the admin entry in `srijika.workspace.json`, check the workspace, rebuild the admin and update the ingress. To use a dedicated hostname, change the host and use `/` as its mount. An invalid mount or an exact collision on the same host fails validation. Disabling the admin returns HTTP 404 for its pages. In an API-only deployment omit the admin process.

## Browse resources and records

New workspaces created with `--apps admin` include Srijika Studio branding. Each operator sees the resources and actions allowed by your API.

![Resource directory with editable and read-only resources](../apps/portal/public/admin-overview.png)

Press **/** on Overview to focus resource search. Type a name, filter by access or switch between grid and list. Counts reflect the resources and fields available to the current account. Editable means at least one action is available. The API checks each record and action separately.

Open a resource to browse records. **Search this page** matches text in the current page's visible fields. Use **Filters & sorting** for exact field filters across pages, sort order and page size. **Reset filters** returns to the first page. Open a linked name or ID for details. Select a shortened ID to expand it. Use **New record** or **Save changes** where permitted.

![Records, field filters and create form](../apps/portal/public/admin-records.png)

On a phone, open the menu in the header to navigate or sign out. The theme button remembers the light or dark preference in this browser.

### Upgrade a customized admin

Updating the CLI leaves existing workspaces intact. Commit or back up the admin first. Generate a separate reference workspace from a directory outside your project.

```sh
npx --yes @srijika/cli@0.10.1 backend workspace create admin-reference --database sqlite --apps admin
```

Compare the two `apps/admin` folders. Merge the generated pages, `app/admin.css`, layout and components. Keep your custom routes, `components/Customize.jsx`, sign-in code and API bindings. Pass project links through the `extra` prop on `Workspace`. Keep the original workspace manifest and database. Run `pnpm --filter admin build` in your workspace and check both read-only and editing accounts before deploying.

## Orders workflow

Open **orders**. Filter and sort using the fields declared by the resource and allowed for the current operation. Filters and pagination are part of the URL. Follow an ID to view the record. A reader can inspect the order. An editor can create an order and edit its note. A declared delete or custom operation appears on the detail page with explicit confirmation. For a custom operation enter its documented JSON input.

The server evaluates the configured admin admission check and operation policies. The metadata endpoint `GET /api/_admin/capabilities` is registered only when the API has an `admin.allow(actor)` binding. A resource and record ID narrow the result. Operation-specific field visibility and row scopes determine the available controls. Direct writes through the API enforce the policies again.

Application-specific controls can live in `apps/admin/components/Customize.jsx`. The page passes the resource name and the record projected for the operator. Schema export updates the contract artifacts independently of this component.

## Verify a deployment locally

Build the repository CLI, scaffold a fresh workspace with the admin, install its packages, apply its migrations and run `pnpm --filter admin build`. From the source repository run:

```sh
node tests/e2e/generated-admin-smoke.mjs /absolute/path/to/shop
```

For an alternate mount, rebuild and pass it as the second argument. The test starts its own API and enabled and disabled admin processes on loopback. It creates test orders in the specified workspace. Use a disposable local workspace. It checks keyboard navigation, filter state, record editing, signed-out and read-only access, host restrictions, and the narrow-screen detail view.
