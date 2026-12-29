# Trace a backend change

[Trace a Python worker, its frontend and affected tests](BACKEND_PYTHON_IMPACT.md) from a single order field.

The backend compiler and workspace index expose one directed graph. Each edge points from a consumer to a dependency. An upstream trace answers what a node uses. A downstream trace answers which nodes could change when that dependency changes.

A field has a stable ID such as `orders/field/status`. Its list filter, operation, typed client method and generated admin screen have their own IDs. Each connection records a reason and a project-relative file, line and column. Declared foreign keys can connect resources. Migration snapshots connect changed columns to versioned migrations. The external-consumers node records the boundary where privately deployed clients cannot be enumerated.

## Follow an order across backends

Use [CLI 0.31.1](BACKEND_PATHS.md#install-from-npm) for the native trace. Match the VS Code extension and MCP server to the same version. From the repository root, build the CLI and create a disposable hybrid project in Bash. Pick `go` or `rust` for this example. The migration command writes review files in the disposable project and leaves the database untouched.

```sh
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
target=go
demo="$(mktemp -d)/orders"
node "$cli" backend workspace create "$demo" --target "$target" --mode hybrid --database sqlite --apps admin,seller
node "$cli" backend migrate plan "$demo/apps/api" --target "$target"
node "$cli" backend impact "$demo" --node orders/field/status --direction downstream --limit 50 --json
node "$cli" backend impact "$demo" --node orders/operation/cancel --direction upstream --limit 50 --json
```

1. Find `migration/000001` in the downstream results. Its reason points to the status column in the review snapshot.
2. Follow `orders/field/status` → `orders/operation/cancel` → `orders/client/cancel` → `screen/admin/orders`. The operation can return this field, a typed client calls it and the admin can present it to a permitted user. The contract and the list filter also depend on the field.
3. In the upstream results, inspect `orders/grant/cancel` and `orders/policy/editor`. A managed alias adds its own route check alongside the canonical grant. These nodes describe required checks. They do not contain a list of accounts or live access decisions.
4. Follow `orders/implementation/cancel` to the selected binding. In Go the handler imports the shared shipping package, including `quote.go`. In Rust the handler uses its private `shipping.rs` module. The implementation ID stays the same. Only the local source references change.
5. For a TypeScript hybrid starter, inspect `orders/field/note` and `orders/operation/annotate`. A TypeScript project declaring `orders.cancel` uses the same cancellation IDs as the native projects.

Use `backend inspect "$demo" --search shipping --limit 50` through the same CLI to discover source IDs. A source ID is local to a project. Prefer resource, field, implementation, grant and client IDs in durable connections. Each result has an explanation path with source locations. Lines and columns start at one. Where available, `start` and `end` are zero-based UTF-16 offsets with an exclusive end. Follow `nextOffset` using `--offset` and `--revision` to read subsequent pages. The `tests` list covers the current page. A stale revision requires a fresh query.

The graph includes TypeScript test imports, Go package tests and Rust unit and integration tests. Package and module links describe possible impact. Go files in the same package can share definitions without imports, so the result can include extra tests. An `uncertain` node marks an unresolved reference. Static analysis cannot infer every dynamic call or database dependency. Add the missing relationship explicitly and rerun the trace. The scanner reads local sources and manifests without running the project or following a starter's runtime dependencies outside the API.

## Declare a dynamic connection

The workspace scanner recognizes calls through a local variable initialized from the public package's `createClient` import. Generated admin views use permissions at runtime. Their graph edges describe potential use across roles. Dynamic dispatch, arbitrary business logic, independent applications and test ownership can be described explicitly in `srijika.connections.json` at the workspace root (the API root for a standalone project).

```json
{
  "version": 1,
  "nodes": [
    {
      "id": "test/orders-cancel",
      "kind": "test",
      "label": "Cancel a pending order",
      "file": "tests/orders-cancel.test.ts",
      "line": 1
    }
  ],
  "edges": [
    {
      "from": "orders/operation/cancel",
      "to": "orders/field/status",
      "reason": "Checks status before cancellation",
      "file": "apps/api/src/features/orders/operations/cancel/cancel.action.ts",
      "line": 3
    },
    {
      "from": "test/orders-cancel",
      "to": "orders/operation/cancel",
      "reason": "Exercises the cancellation policy",
      "file": "tests/orders-cancel.test.ts",
      "line": 7
    }
  ]
}
```

Declared node kinds are `test`, `screen`, `gateway` and `external`. Their IDs begin with that kind followed by a slash. Use real project-relative files and one-based lines. Both endpoints must exist. A reference to a renamed field fails validation until its declaration is updated.

`loadBackendImpact(path, index)` returns the graph, workspace root and API root. Reuse a `BackendImpactIndex` between refreshes to retain unchanged resource subgraphs. `traceImpact(graph, id, direction, {revision, limit, offset})` returns unique reachable nodes with one shortest explanation path each. Both directions handle cycles. The default page contains 30 results and the maximum is 100. Pass the previous revision for subsequent pages. A changed revision requires a fresh query. Direct edges retain alternative explanations when two paths reach the same node.

## Explore in the editor

Open the workspace folder or the standalone API folder. Run **Srijika: Explore Backend Connections** from the VS Code command palette. Search for a field ID. Select a result to make it the focus, switch direction to see its dependencies, or filter by destination app. **Open source** takes you to the recorded file and line. **View diagram and paths** opens a read-only diagram and an ordered explanation of the current results. Refresh after saving a declaration. A removed node returns you to the selector.

In a hybrid Go project, select `orders/operation/cancel`. **Open operation owner** leads to the Go function. **Affected tests** lists consumers across apps. Use **Inspect impact path** to open the binding that connects the contract to the function. A package test must be present for the final steps below to appear.

![Operation owner and affected tests in the editor](images/backend-editor-owner.png)

![Path from order status through the cancellation handler to a Go test](images/backend-editor-path.png)

## Explore as an operator

In the static admin, open **Connections**. Search for a node by name, kind or ID. Select **Affected consumers** to see what uses it, or **Dependencies** to see what it needs. Use **Filter paths** to narrow the destinations. **View path** explains each step on a shortest route. The search stays in the browser. To check a role change, reopen the graph after saving permissions. Both administration access and graph access are required with built-in identity. Source paths, unresolved references, account memberships and tests stay private to the local tooling.

![Permission, operation and client path in the static admin](images/backend-static-impact.png)

For the generated dashboard, follow these steps.

Enable the generated admin and configure `admin.graphApps(actor)` in the server bindings. Return the dashboard IDs the current operator can inspect, or `false` to deny graph access. The starter grants the editor this view. Open **Connections**, select **orders.note (field)**, then select **seller** as the destination app and click **Explore**. The explanatory list includes the list operation, its client method and the seller dashboard.

The admin endpoint builds an operator-specific graph from visible resources, operation policies and permitted apps. The API excludes source paths, policy names, tests and internal gateways from the response. Its revision identifies only the projected content. The editor uses the full local source graph.

The Node admin checks permissions on every request. It returns an empty graph when the operator has no visible operations. Configure `admin.graphApps(actor)` to return an empty array when the operator may inspect operations without dashboard connections. The endpoint reads the workspace graph only when at least one operation is visible and at least one app is permitted, and reuses a successful workspace snapshot for two seconds.

![Orders note impact paths in the operator admin](images/backend-operator-connections.png)
