# Trace an order change through Python and the browser

Use the [shared graph](BACKEND_IMPACT_GRAPH.md) to answer two questions before changing a field. Which screens and workers depend on it? Which implementation, access checks and service calls does the operation use?

## Find the owner

Run these commands from a [source checkout](DEVELOPMENT.md). They use a disposable copy of the [sales worker](BACKEND_PYTHON_GATEWAYS.md). You do not need an interpreter, a running service, Python packages or a database. Planning a migration writes a snapshot inside the copy.

```sh
set -eu
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
api="$(mktemp -d)/sales"
cp -R examples/python-gateway "$api"
node "$cli" backend migrate plan "$api" --target python
node "$cli" backend inspect "$api" --target python --search summarize
node "$cli" backend impact "$api" --target python --node orders/field/morning --direction downstream --limit 50
node "$cli" backend impact "$api" --target python --node orders/operation/summary --direction upstream
```

Follow the downstream path from `orders/field/morning` to the summary operation and the `summarize` worker in `worker.py`. The migration snapshot records the affected column. The upstream trace identifies the policy, the Python guard, the authentication provider and the `sales` and `fees` gateways. Open the location for `orders/implementation/summary` in `srijika.bindings.json`, then follow its Python symbol to [the owning feature](../examples/python-gateway/src/features/orders/operations/summary/summary.py).

For a configured workspace pass its root to include frontend consumers. The saved target is the default. Try `backend impact shop --node orders/field/note --limit 50` on a Python workspace with a storefront. The list client connects the field to the screen. Select `--target python` explicitly for a mixed service with multiple binding targets. Other targets keep their own source analysis.

The offline test creates a workspace with the sales worker, a frontend, a migration and a Python test. It checks the paths, changes the test, and compares the refreshed index with a clean build.

```sh
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/backend-impact-python.test.ts
```

## Inspect a plain Python folder

```sh
node "$cli" backend inspect "$api" --target python --architecture-only --search worker.py
node "$cli" backend impact "$api" --target python --architecture-only --node file/worker.py --direction upstream
```

Pass the package directory directly in this mode. The scanner reads local source and imports without running project code. It skips generated output, virtual environments and installed packages. Local modules, named functions, methods, classes and tests have path-based identities. A library switch preserves the IDs of unchanged local paths and qualified names. Re-run the query after renaming a module. Each path gives one-based lines and columns. Use `--offset` and the same `--revision` for subsequent pages.

## Record a reviewed connection

On the Python target, `observed` edges come from code and contract analysis. A path can include conservative links, such as all operations an adapter can serve. Unresolved imports, request paths, worker handlers and field lookups can produce `uncertain` nodes. The scanner cannot prove which runtime branch runs.

For an import such as `import_module(name)` on line 5 of `src/loader.py`, first check every possible local target. Record the exact list in `srijika.python.json` at the API root.

```json
{
  "version": 1,
  "edges": [{ "file": "src/loader.py", "line": 5, "targets": ["src/shared/money/__init__.py"] }]
}
```

The resulting edge is `reviewed`. Moving the call requires a new review. Keep the [ownership checks](BACKEND_PYTHON_ARCHITECTURE.md) in your tests.

For a dynamic URL, add an explicit edge to `srijika.connections.json` at the workspace root. This example describes the second request in the standalone sales copy. Check the source line before adapting it. In a workspace include the app prefix in both file paths, such as `apps/api/client.py`.

```json
{
  "version": 1,
  "nodes": [],
  "edges": [
    {
      "from": "file/client.py",
      "to": "orders/contract/summary",
      "file": "client.py",
      "line": 20,
      "reason": "Submits the order summary"
    }
  ]
}
```

A reviewed edge supplements the source evidence. An unresolved call can still have other targets. Keep credentials and customer data out of connection names and reasons.

## Check the operator view

In a Python starter with built-in identity and the [static admin](BACKEND_STATIC_ADMIN.md), open **Connections**. Choose `orders.note` and **Affected consumers** to see permitted clients and screens. Select a client and **Dependencies** to follow it back to visible fields and access checks. An operator needs both **Open admin panel** and **View Connections**. [Route grants and business policies](BACKEND_PYTHON_ROLES.md) restrict each view. Source paths, test names, private fields, policy implementations and internal workers stay local.

The starter supplies `Roles` with a small mapping in `apps/api/src/main.py`. Admin clients reflect the selected Orders operations. Each starter storefront uses `orders/client/list`. When adding or changing screens, review these entries along with the caller. For example, a screen that reads one order uses `"details": ("orders/client/read",)`. The map cannot grant permission. Disabling admin with `SRIJIKA_ADMIN_ENABLED=false` also disables the graph in this starter. Headless starters omit the operator view.
