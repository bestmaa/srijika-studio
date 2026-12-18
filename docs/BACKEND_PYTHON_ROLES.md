# Manage Python teams and route permissions

Choose the built-in tables for accounts, sessions, recovery, departments, roles, permissions, memberships and activity. Apply their reviewed migrations with the application database before enabling local access. Keep the first owner installation proof private. See the [Python identity guide](BACKEND_PYTHON_IDENTITY.md) for setup, password changes and recovery.

## Attach role checks

Use the same service for the public API and the admin. Attach roles before mounting the [ASGI](BACKEND_PYTHON_ASGI.md) or [WSGI](BACKEND_PYTHON_WSGI.md) application. Pass the wrapped service to every public entry point, including direct requests.

```python
from srijika_service import create_service
from srijika_service.identity import with_identity
from srijika_service.roles import Roles

service = create_service(repository)
roles = Roles(service, graph={"desk": ("orders/client/read",)})
managed = with_identity(service, root, origin=origin, access=roles)
```

Here `repository` is the opened SQLite or PostgreSQL provider, `root` is the API directory as a `Path` and `origin` is the exact HTTPS origin. Use `local_http=True` only for a loopback HTTP development origin. Serve the [static admin](BACKEND_STATIC_ADMIN.md) on the same origin. The graph option lists public application names and their client calls. Pass an empty dictionary for a graph without screens. Omit the option to disable the graph. Use `admin=False` to disable setup and admin views on this host. A service built without `with_identity` remains available for custom authentication.

The sample Orders policy expects the literal principal `staff`. For that exercise, pass the same `principal=lambda user: "staff"` to both constructors. In an application the default is the username. When your policy needs a stable account key, pass `principal=lambda user: user.id` to both. Explicit authorization headers use the application's authentication provider. That provider must enforce its own permissions. Built-in management routes require local sessions.

## Grant only the needed routes

1. Sign in as the owner. In **Team access → Members**, choose a username and an initial password for the new account.
2. In **Roles & API access**, create an order reader role and select `GET /api/orders`. Select `GET /api/orders/:id` separately if readers may open a single order. Keep writes and custom actions unchecked.
3. In **Members**, choose the account, select the **global** department and save the assigned role. A departmental assignment alone provides no global API grants.
4. Try the list and detail requests in a separate session. To permit admin entry add **Open admin panel**. For the filtered graph also select **View Connections**.
5. Remove a grant and save. Repeat the request from the existing session. Each request reads current grants. A disabled account loses its sessions, including on another host using the same database.

| Request                                                                   | Active owner         | Member with only the global list grant | Additional member grant          |
| ------------------------------------------------------------------------- | -------------------- | -------------------------------------- | -------------------------------- |
| List orders                                                               | Allowed              | Allowed                                | None                             |
| Open an order                                                             | Allowed              | Denied                                 | `GET /api/orders/:id`            |
| Cancel an order                                                           | Allowed              | Denied                                 | `POST /api/orders/:id/cancel`    |
| Open the admin                                                            | Allowed when enabled | Denied                                 | `admin.access`                   |
| View Connections                                                          | Allowed when enabled | Denied                                 | `admin.access` and `admin.graph` |
| Create accounts, assign roles, reset another password or inspect activity | Allowed              | Denied                                 | Owner only                       |

These are route checks. [Business policies](BACKEND_PYTHON_OPERATIONS.md) still apply to owners and members. They can deny the operation or narrow records and fields. A registered alias requires both its own grant and the original operation grant. For example, a member using `POST /api/desk/:id/void` for `orders.cancel` needs both that permission and `POST /api/orders/:id/cancel`. Revoking either blocks the alias on the next request. Keep the original method and identifier requirement. A standalone custom operation has its own method and path grant. Private fields and ungranted operations stay out of the graph. The last active owner cannot be deactivated or demoted. Creating, changing or removing memberships is recorded in the activity log.

## Supply a custom resolver

Pass a synchronous `resolve` callback to replace the membership lookup for active members. The callback receives the current identity transaction, user, canonical permission code and department. Only a literal `True` grants access. Unknown codes stay denied. Account administration and protection of the last owner remain built in.

```python
from srijika_service.identity import Transaction, User

def resolve(tx: Transaction, user: User, code: str, department: str) -> bool:
    if department != "global" or code != "GET /api/orders":
        return False
    row = tx.one("SELECT active FROM srijika_data.accounts WHERE id=?", user.id)
    return row == (1,) and user.username == "reader"

roles = Roles(service, resolve=resolve)
managed = with_identity(service, root, origin=origin, access=roles)
```

This example allows only the named reader to list orders. To retain the admin's role assignments, use the default resolver. Use `roles.allows(tx, user, "reports.read", department)` inside a custom module to check a department-specific grant.

## Verify the configuration

From the repository root on Linux with Chromium installed and Python 3.11 or newer, run the direct, WSGI and browser checks. They use isolated SQLite files and a temporary first owner.

```sh
SRIJIKA_TEST_PYTHON=python3 SRIJIKA_TEST_PYTHON_BROWSER=1 \
  pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts \
  test/backend-python-roles.test.ts test/backend-python-roles-browser.test.ts
```
