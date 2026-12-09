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
