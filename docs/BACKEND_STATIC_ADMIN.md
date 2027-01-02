# Serve a static admin with your API

Run Srijika Studio on the API port with TypeScript, Go, Rust or [Python](BACKEND_PYTHON_WORKSPACE.md#open-the-optional-admin). A Go, Rust or Python deployment can serve the admin without a JavaScript server. The browser runs the interface and the API checks each session, permission and operation.

| Hosting choice                             | What to run                                                                                             |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| Static admin on the API                    | Build the public files and point the API at the complete output directory.                              |
| Independent asset host                     | Serve those files from a web server and [proxy the API on the same origin](#use-a-separate-asset-host). |
| [Hosted Next.js admin](BACKEND_ADMIN.md)   | Keep `apps/admin` and its existing server, custom components and mount settings.                        |
| [Your own frontend](BACKEND_PUBLIC_API.md) | Use the exported API client. Omit `admin` from `--apps` for a new headless workspace.                   |

## Build a local example

On Linux or WSL, [install CLI 0.32.0](BACKEND_PATHS.md#install-from-npm) or build it from a [source checkout](DEVELOPMENT.md). The default build includes two optional panels. Use `--bundle` if your API host only serves the original four files. If you already set `cli` in the installation shell, skip the first two lines. The [native SQLite guide](BACKEND_NATIVE_SQLITE.md) lists the additional compilers for Go and Rust.

Choose `target=go`, `target=rust` or `target=typescript`. Run these Bash commands in one shell to create a disposable workspace for one API process. For a source build, start at the repository root.

```sh
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
target=go
work="$(mktemp -d)"
shop="$work/shop"
node "$cli" backend workspace create "$shop" --target "$target" --database sqlite --apps admin
cd "$shop"
api=apps/api
node "$cli" backend migrate plan "$api" --target "$target" --dry-run
```

Review the proposed SQL for Orders and the account tables. Continue with the local migration. For a [PostgreSQL workspace](BACKEND_DATABASE_SETUP.md), deploy and verify the reviewed migrations separately. The static build uses the same command with either database.

```sh
node "$cli" backend migrate plan "$api" --target "$target"
node "$cli" backend migrate apply "$api"
node "$cli" backend migrate inspect "$api"
```

### Build the public files

For an existing workspace, start here with `cli` pointing to the installed script. Run the build from the workspace root containing `srijika.backend.json`. In the example above, stay in `$shop` after running the migrations against `apps/api`. The command requires the starter adapter, built-in authentication and `admin` in the selected apps. Update older API hosts to a version that supports static files before deploying.

```sh
node "$cli" backend admin build . --out "$PWD/admin-dist" \
  --mount /ops/desk --brand 'Test Kitchen'
```

Choose a new output directory each time. Deploy the complete build together.

| CLI and API host                                                | Files to deploy                                                                                     |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| CLI 0.24.0 and a host with [panel loading](ADMIN_NAVIGATION.md) | `index.html`, `admin.js`, `admin.css`, `admin.json`, `graph.js` and `team.js`                       |
| CLI 0.24.0 targeting a 0.23.0 host                              | Add `--bundle` to the build command. Deploy `index.html`, `admin.js`, `admin.css` and `admin.json`. |
| CLI 0.23.0 with either host                                     | Deploy the four original files. CLI 0.23.0 does not accept `--bundle`.                              |

The build leaves the Next.js application in place. It does not copy its custom components.

To check startup, reload the admin with the browser network panel open. The browser should request `admin.json` and `/api/_modules/auth/me` in parallel. It waits for the mount and session checks before it displays a form or a workspace. Only signed-out visitors need `auth/status`. Signed-in users go straight to the permissions check. The default build loads the team and graph panels on demand.

- The default mount is `/admin`. Each path segment accepts lowercase letters, digits and hyphens. Use up to 160 characters, without a trailing slash. Keep `/api` and `/readyz` and their descendants reserved for the server.
- The default brand is `Srijika Studio`. Choose a visible name of up to 120 characters. Anyone who opens the page can see it.
- Rebuild to change the mount or brand. Keep credentials, setup codes, database files and the workspace outside the public directory.

### Start the API

In the same local workspace, keep port 3000 free. The example relaxes the cookie's HTTPS requirement for this loopback test only.

```sh
export SRIJIKA_ADMIN_DIST="$PWD/admin-dist"
export SRIJIKA_LOCAL_HTTP=1
unset SRIJIKA_ADMIN_ENABLED SRIJIKA_ORIGIN
case "$target" in
  go)
    CGO_ENABLED=1 go build -mod=readonly -o orders ./apps/api/cmd/orders &&
      ./orders --port 3000 --managed apps/api
    ;;
  rust)
    cargo build --locked --manifest-path apps/api/Cargo.toml --target-dir target &&
      ./target/debug/srijika-orders --port 3000 --managed apps/api
    ;;
  typescript)
    node "$cli" backend serve apps/api --port 3000
    ;;
esac
```

Visit `http://127.0.0.1:3000/ops/desk`. Use the exact host and port from the API. A separate Next.js process is optional. The native hosts require `--managed apps/api` for the built-in accounts. The server loads the build at startup. Restart it after replacing the files. After this local test, run `unset SRIJIKA_LOCAL_HTTP SRIJIKA_ADMIN_DIST` in the shell.

## Verify access

![Srijika Studio team access with a new account awaiting role assignment](images/backend-static-team.png)

1. On the first visit, read `apps/api/.srijika/owner-setup.txt` privately on the API host. Enter the installation code, a username and a password of 12 to 256 characters. Select **Create owner** and save the recovery code privately. Choose **Continue to sign in**. An existing installation goes directly to sign-in.
2. In **Resources**, search for Orders. Open **New record**, add a note and create the order. Open **Edit**, refresh the page, then save a changed note. Direct navigation to `/ops/desk/resources/orders` should return to the list.
3. As owner, open **Team access** at `/ops/desk/team-access`. In **Members**, enter a username and an initial password, then select **Add account**. In a separate browser profile, sign in as that user and confirm **Access denied**.
4. As owner, open **Roles & API access**. Name a new role `Order reader`. Check **Open admin panel**, `GET /api/orders` and `GET /api/orders/:id`. Select **Create role**. In **Members**, select the new account, choose the `global` department, check **Order reader** and select **Save roles**. Have the user sign in again and verify they can read Orders without editing them.
5. Open **Connections** at `/ops/desk/graph` and search for Orders. Only grant **View Connections** (`admin.graph`) to users who need the graph. It also requires **Open admin panel** (`admin.access`). Application policies can further restrict access.
6. **Sign out** and reopen a saved edit link. The user must sign in again. An expired or revoked session also requires a fresh sign-in. Use **Recover owner account** with the saved recovery code if needed.

Only owners can manage the team. Use **Members** to reset a password or suspend an account. **Security history** shows recent account and access changes. Use **Departments** to group staff. Department-specific roles do not grant global panel or API access.

## Use a separate asset host

Keep one public HTTPS origin such as `https://staff.example.com`. A reverse proxy can route files and API requests to different internal services. Configure routes in this order.

| Public path                                                                                                    | Destination                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/*`                                                                                                       | Forward the original path, query, method, body, Origin and cookies to the API. Return its status, JSON and Set-Cookie headers unchanged. |
| `/ops/desk/admin.js`, `/ops/desk/graph.js`, `/ops/desk/team.js`, `/ops/desk/admin.css`, `/ops/desk/admin.json` | Serve the corresponding build file with the correct JavaScript, CSS or JSON content type.                                                |
| `/ops/desk`, `/ops/desk/` and clean page paths below it                                                        | Serve `index.html` so record URLs and refresh work. Return 404 for missing assets and invalid paths.                                     |

Leave `SRIJIKA_ADMIN_DIST` unset on the API in this arrangement. Set `SRIJIKA_ORIGIN=https://staff.example.com` on the API, without a path or trailing slash. Use the same setting when a public proxy fronts an API that serves the files itself. Keep the origin check enabled for browser writes.

The static app sends same-origin requests with the API's `sj_session` cookie. Use HTTPS, keep `SRIJIKA_LOCAL_HTTP` unset and preserve `HttpOnly`, `Secure`, `SameSite=Strict` and `Path=/`. Use a dedicated trusted origin. Exclude cookies from asset logs and forward them only to the API. Disable caching for the admin and authenticated responses. Serve scripts and styles from the same origin and prevent framing. Rate-limit setup, login and recovery.

To disable the panel, set `SRIJIKA_ADMIN_ENABLED=false` and restart the API. Disable any independent static route or hosted Next.js admin too. Confirm the mount and `/api/_admin/capabilities` return 404. Resource APIs continue to enforce their own permissions. To keep a hosted admin while removing just the embedded files, unset `SRIJIKA_ADMIN_DIST` and restart the API.

## Check the browser workflow

From the repository root, with the CLI built, Playwright Chromium installed and the chosen compiler available, run [the browser checks](../tests/e2e/static-admin.ts) against a disposable SQLite workspace.

```sh
node --experimental-strip-types tests/e2e/static-admin.ts go
```

Substitute `rust` or `typescript`, or omit the target to check all three. The checks cover disabled routes, first-owner setup, sign-in, direct navigation, editing, team access, graph visibility, logout and session expiry.
