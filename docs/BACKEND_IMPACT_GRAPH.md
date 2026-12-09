# Trace a backend change

The backend compiler and workspace index expose one directed graph. Each edge points from a consumer to a dependency. An upstream trace answers what a node uses. A downstream trace answers which nodes could change when that dependency changes.

A field has a stable ID such as `orders/field/status`. Its list filter, operation, typed client method and generated admin screen have their own IDs. Each connection records a reason and a project-relative file, line and column. Declared foreign keys can connect resources. Migration snapshots connect changed columns to versioned migrations. The external-consumers node records the boundary where privately deployed clients cannot be enumerated.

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

## Explore as an operator

Enable the generated admin and configure `admin.graphApps(actor)` in the server bindings. Return the dashboard IDs the current operator can inspect, or `false` to deny graph access. The starter grants the editor this view. Open **Connections**, select **orders.note (field)**, then select **seller** as the destination app and click **Explore**. The explanatory list includes the list operation, its client method and the seller dashboard.

The admin endpoint builds an operator-specific graph from visible resources, operation policies and permitted apps. The API excludes source paths, policy names, tests and internal gateways from the response. Its revision identifies only the projected content. The editor uses the full local source graph.

![Orders note impact paths in the operator admin](images/backend-operator-connections.png)
