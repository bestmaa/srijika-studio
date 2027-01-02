# Set up and manage Srijika Studio admin access

When you include `admin` in a new service workspace, the first visit to `/admin` opens owner setup. Later visits ask for a username and password. There is no shared default password, and you do not need to set an environment variable to create the first account.

For a native host, follow the browser setup and session guide for [Go](BACKEND_GO_IDENTITY.md) or [Rust](BACKEND_RUST_IDENTITY.md). Those guides explain which admin features each host supports.

This guide uses the hosted Next.js admin. To serve the same API with a browser build on one port, see [static admin setup, branding and hosting](BACKEND_STATIC_ADMIN.md).

The hosted admin checks the configured host before contacting the API. For a visitor without a built-in session, it checks admin permissions and owner setup status in parallel. An independently disabled admin API still returns a 404. An existing session checks permissions first and requests setup status only if access is denied. Custom authentication skips built-in setup entirely. These checks run afresh on each visit.

## Create the first owner

This example uses SQLite. For PGlite or PostgreSQL, choose the driver and follow the [database setup guide](BACKEND_DATABASE_SETUP.md). If the API already exists, skip workspace creation and check [how to upgrade](#upgrade-a-customized-admin) first.

```sh
npx @srijika/cli backend workspace create shop --database sqlite --apps admin
cd shop
pnpm install
pnpm --filter api exec srijika backend setup --json
```

Review the SQL, including the account, session, role and activity tables. From `shop`, run the following commands with the reviewed `planId` in place of `PLAN_ID`. The filter runs each command in the API directory.

```sh
pnpm --filter api exec srijika backend setup --apply PLAN_ID
pnpm --filter api exec srijika backend setup --verify
pnpm --filter api dev
```

In another terminal in `shop`, run `pnpm --filter admin dev --port 3001`. The API listens on port 3000 by default.

1. Open `http://localhost:3001/admin`. The first visit creates a private installation code on the machine running the API.
2. Read `apps/api/.srijika/owner-setup.txt` on that machine and enter the code in the setup form. Keep this file out of Git, images and web roots. Visiting the page alone cannot claim the installation.
3. Choose a username beginning with a letter and a password of 12 to 256 characters. Select **Create owner**. Save the recovery code when it appears. You only see it once.
4. Select **Continue to sign in** and use the new account. Setup closes as soon as the first account exists. If someone else completed setup, ask the owner to create an account for you.

The API needs a writable private `.srijika` directory during browser setup. If the filesystem is read-only, create the first owner from an operator terminal before starting the API. For multiple replicas, complete setup on one instance before enabling the others.

## Give a colleague read-only access

As an owner, select **Team access → Members → Add member**. Create a staff account with a unique username and initial password. This gives the person a login. An owner still decides what they can open.

1. Under **Roles & API access**, create a role such as **Order viewer**. Select **Open admin panel** (`admin.access`), `GET /api/orders` and `GET /api/orders/:id`. Leave the write operations unchecked. Save the role.
2. Go to **Members**, choose **Manage** next to the account, select `global` as the department, check the role and select **Save roles**. A department such as `kitchen` can scope a module permission to that team. Admin entry and generated resource routes use only `global` assignments.
3. Sign in as the new user in a separate browser profile. They should see Orders, open an order and have no create or edit control. Try a direct write with the same user session and expect HTTP 403.

| Access needed                                     | Grant                                                    |
| ------------------------------------------------- | -------------------------------------------------------- |
| Call an API from a separate frontend              | Only the required methods and paths                      |
| Browse resources in the admin                     | `admin.access` plus the appropriate list and read routes |
| Change order notes                                | Add `PATCH /api/orders/:id` to the reader's grants       |
| Inspect permitted connections                     | Add `admin.graph` alongside admin entry                  |
| Manage accounts, role grants and security history | Keep this responsibility with an owner                   |

Use the [Go permission matrix](BACKEND_GO_PERMISSIONS.md#permission-matrix) or [Rust permission matrix](BACKEND_RUST_PERMISSIONS.md#permission-matrix) to check grants for custom URLs and separate API clients.

For a custom frontend, send JSON with `username` and `password` to `POST /api/_modules/auth/sign-in` over HTTPS on the same origin. Use the returned HTTP-only session cookie with API requests. Check `GET /api/_modules/auth/me` for the signed-in identity and send an empty JSON object to `POST /api/_modules/auth/sign-out` to end the session. The generated admin scopes its own browser cookie to its mount. An API client should sign in through its own login flow.

A path containing `:id` applies to the operation across records. Keep row and field limits in your server policies. A checked route cannot override those limits. For example, a manager can be allowed to edit an order but still be restricted to their branch. A new operation needs an explicit grant for staff. Editing a role changes access for everyone assigned to it. Review other roles before assuming a permission has been removed.

Owners can suspend accounts, reset passwords or change ownership. At least one active owner must remain. Use **Security history** to review sign-ins and changes to accounts and roles.

## Recover access

Use **Forgot password?** with the recovery code saved at setup. Save the replacement code after a successful reset. The old code stops working. If a staff member cannot sign in, an owner can reset their password in **Team access**. Password resets revoke previous sessions.

If you lose the last owner's credentials, use an operator terminal with access to the API database. Stop the local API first. From the workspace root, replace `alex` with the existing active owner's username.

```sh
pnpm --filter api exec srijika backend owner recover --username alex
```

Enter and confirm the new password at the hidden prompt, restart the API and sign in again. Recovery cannot promote a staff account. A CLI reset invalidates the previous recovery code. CLI commands do not print a new code. Keep operator access available for another reset if needed. For an empty installation only, use `pnpm --filter api exec srijika backend owner create --username alex` instead of the browser setup. Keep passwords out of arguments and shell history.

If sign-in returns HTTP 429, wait five minutes before trying again. Check **Team access → Security history** for failed attempts.

## Choose the authentication model

- **Built-in**. Include `--apps admin` for the setup and login flow above. This selects `--auth builtin` by default. Extend the generated code in `apps/api/srijika.server.ts` and `apps/admin`. Consult [server policies](BACKEND_OPERATIONS.md) before changing your identity provider.
- **Custom**. Include `--apps admin --auth custom` for the editable token example. Give `ORDERS_READ_TOKEN` and `ORDERS_EDIT_TOKEN` distinct secret values on the API. Enable the admin on both processes with `SRIJIKA_ADMIN_ENABLED=true` and set `SRIJIKA_ADMIN_HOST` on the admin. Enter the appropriate token at sign-in. To use a trusted proxy, replace the authentication binding and control sign-out at the proxy. Strip untrusted identity headers at ingress.
- **Headless**. Omit `--apps` to generate just the API and client, or list only your own dashboards. A separately hosted frontend can use the [public contract](BACKEND_PUBLIC_API.md). Protect each operation with the application's own policies.

## Enable a deployment

1. Serve the admin over HTTPS. Set `SRIJIKA_ADMIN_HOST` on the admin process to the exact expected Host header, including a nonstandard port. Set `API_ORIGIN` to the trusted API origin if the API runs elsewhere. Keep the internal connection private and rate-limit setup, login and recovery at ingress.
2. Preserve the original Host header and send the reserved mount and all descendants to the admin. To change the mount, edit `srijika.workspace.json`, check the workspace, rebuild the admin and update ingress. For a dedicated hostname use `/` as the mount.
3. To disable the panel, set `SRIJIKA_ADMIN_ENABLED=false` on both processes and restart. Keep the prefix reserved. Verify that the panel returns 404 and that your API still enforces its own access rules.

## Browse resources and records

New workspaces created with `--apps admin` include Srijika Studio branding. Each operator sees the resources and actions allowed by your API.

![Resource directory with editable and read-only resources](../apps/portal/public/admin-overview.png)

Press **/** on Overview to focus resource search. Type a name, filter by access or switch between grid and list. Counts reflect the resources and fields available to the current account. Editable means at least one action is available. The API checks each record and action separately.

Open a resource to browse records. **Search this page** matches text in the current page's visible fields. Use **Filters & sorting** for exact field filters across pages, sort order and page size. **Reset filters** returns to the first page. Open a linked name or ID for details. Select a shortened ID to expand it. Use **New record** or **Save changes** where permitted.

![Records, field filters and create form](../apps/portal/public/admin-records.png)

On a phone, open the menu in the header to navigate or sign out. The theme button remembers the light or dark preference in this browser.

### Upgrade a customized admin

Updating the CLI leaves existing workspaces intact. Commit or back up the admin first. Generate a separate reference workspace from a directory outside your project. The command below recreates the 0.11.0 baseline. To compare with [0.32.0](BACKEND_PATHS.md#install-from-npm), repeat it with `node "$cli"` in place of `npx --yes @srijika/cli@0.11.0` and use a different workspace name.

```sh
npx --yes @srijika/cli@0.11.0 backend workspace create admin-reference --database sqlite --apps admin
```

For the faster sign-in path, compare `apps/admin/lib/admin-entry.ts` and `apps/admin/app/[[...segments]]/page.tsx` with the new reference. Keep your host checks and authentication settings. Verify that a disabled API still hides the admin page.

For a visual update only, generate the reference with `--auth custom` if you already use token login. Compare the two `apps/admin` folders. Keep project routes, `components/Customize.jsx`, sign-in logic and API bindings. Pass project links through the `extra` prop on `Workspace`.

To adopt built-in accounts, compare **both** `apps/api` and `apps/admin`. Review the module manifest, resources, server bindings, session helpers and sign-in pages together. Merge your business rules into the new bindings. Keep the existing workspace manifest, database selection, migration history and data. Resolve collisions with existing account and role tables explicitly. Back up the database and test the migration on a copy before deploying.

Run the API setup preview against the combined source, review and apply the migration, then build both apps. Verify first-owner setup on a clean database and confirm that an existing account blocks setup on the upgraded database. Test an owner, a read-only user and an unauthenticated request before switching traffic.

## Orders workflow

Open **orders**. Filter and sort using the fields declared by the resource and allowed for the current operation. Filters and pagination are part of the URL. Follow an ID to view the record. A reader can inspect the order. An editor can create an order and edit its note. A declared delete or custom operation appears on the detail page with explicit confirmation. For a custom operation enter its documented JSON input.

The server evaluates the configured admin admission check and operation policies. The metadata endpoint `GET /api/_admin/capabilities` is registered only when the API has an `admin.allow(actor)` binding. A resource and record ID narrow the result. Operation-specific field visibility and row scopes determine the available controls. Direct writes through the API enforce the policies again.

Application-specific controls can live in `apps/admin/components/Customize.jsx`. The page passes the resource name and the record projected for the operator. Schema export updates the contract artifacts independently of this component.

## Verify a deployment locally

Build the repository CLI, scaffold a fresh workspace with `--apps admin --auth custom` for the token example, install its packages, apply its migrations and run `pnpm --filter admin build`. From the source repository run:

```sh
node tests/e2e/generated-admin-smoke.mjs /absolute/path/to/shop
```

For an alternate mount, rebuild and pass it as the second argument. The test starts its own API and enabled and disabled admin processes on loopback. It creates test orders in the specified workspace. Use a disposable local workspace. It checks keyboard navigation, filter state, record editing, signed-out and read-only access, host restrictions, and the narrow-screen detail view.
