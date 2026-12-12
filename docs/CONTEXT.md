# Source graph and focused context

Use a build whose help lists `srijika context`. Version 0.9.1 provides
`backend impact` for service workspaces. It predates the broader source graph.
The new context command reads local files without starting the project or
opening a database. Keep the existing CLI available during upgrades.

## Trace a change

Start from the root of a service workspace. Inspect a field before renaming it.

```sh
srijika context orders/field/note --depth 8 --json
srijika context "route:GET /api/orders"
srijika context file:apps/seller/app/page.jsx
srijika backend impact --node orders/field/note --direction downstream
```

Each edge runs from a consumer to its dependency. A test imports a component,
the component imports a hook, the hook makes a Fetch request, and the matched
route depends on a resource. Follow `caller` paths to find code affected by a
field. Follow `uses` paths to find the inputs of a screen or route. A `reuse`
entry identifies shared code used by a caller. Contracts such as
`orders/contract/list` describe the HTTP shape of an enabled operation.
Each hit carries its owner and project-relative location. Paths list node IDs
in traversal order starting just after the selection. A cyclic path returns
each reachable node once. The shortest path wins.

The scanner resolves relative imports and explicit `compilerOptions.paths`
entries from workspace and app tsconfig.json or jsconfig.json. It recognizes
typed client calls, local literal Fetch paths and named HTTP registrations
such as `app.get('/summary/:id', handler)`. A router constructed with
`new Hono()` can use a custom variable name, including when the Hono import
is aliased. In workspace apps, keep the named `createClient` and `createHooks`
imports from relative `client` and `hooks` modules when copying generated
exports. Calls like `hooks.orders.useList()` then point to the enabled list
operation. The scanner follows local factory variables within the same file.

It conservatively treats a handler
file importing a resource as depending on its fields. Dynamic URLs, custom
wrappers, inherited path mappings and runtime router prefixes may require
manual links. Only unambiguous local matches create an automatic route edge.
Absolute URLs, headers, query values and expression text are excluded from the
Fetch graph. Treat route paths and manifest labels as published metadata.

## Declare a dynamic edge

For a nonliteral call in `apps/seller/app/useOrders.ts`, inspect the graph
to find its request ID. Create `srijika.connections.json` at the workspace
root and adapt the file, line and IDs to your project.

```json
{
  "version": 1,
  "nodes": [],
  "edges": [
    {
      "from": "request/apps/seller/app/useOrders.ts#1",
      "to": "orders/contract/list",
      "file": "apps/seller/app/useOrders.ts",
      "line": 1,
      "reason": "Uses the configured orders URL"
    }
  ]
}
```

The `#1` suffix counts HTTP sites in that file. Review declared links after
reordering calls. Automatic uncertainty remains visible even when an explicit
edge supplements the graph. A missing endpoint or invalid source line fails
the scan. Edits to declared inputs invalidate the revision.

## Bounds and reproducibility

| Option       | Default           | Meaning                                             |
| ------------ | ----------------- | --------------------------------------------------- |
| `--project`  | Current directory | Workspace, API, React or browser project            |
| `--depth`    | 8                 | 1 to 16 steps from the selected node                |
| `--limit`    | 40                | 1 to 100 results per page                           |
| `--bytes`    | 16384             | 1024 to 98304 UTF-8 bytes for the compact JSON body |
| `--offset`   | 0                 | Skip the specified number of ranked results         |
| `--revision` | Current scan      | Reject a later page if the sources changed          |

Use an exact ID, `resource:orders`, `file:src/...` or a quoted
`route:METHOD /path`. Ambiguous file suffixes and routes require a more precise
selector. A byte limit too small for one result produces an error.
`tests` lists test IDs on the current page. Follow `nextOffset` with the same
options and revision until it is null. When `depthLimited` remains true, focus
on the last relevant ID. Run the reported test files with your project runner
and rerun the graph after updating the schema, route, generated client and UI.

```sh
srijika context --graph --format markdown > connections.md
srijika context --graph --format json > connections.json
srijika context --graph --format markdown --check connections.md
srijika context --graph --format json --check connections.json
```

The final two commands serve as CI gates. They compare checked-in artifacts
without replacing them. A source change can invalidate the revision even
when the visible edges stay the same. Regenerate the files after review.
To undo adoption, remove only the optional diagrams and links you added.
A retained `BackendImpactIndex` reuses unchanged source summaries across
inspections and drops deleted files. Each fresh process rebuilds its index.

To compare payload sizes, run the two-dashboard fixture in
`packages/developer-engine/test/context.test.ts`. Serialize the graph and a
three-item first page for `orders` with `JSON.stringify`, then compare
`Buffer.byteLength` on each string. On the initial fixture the full graph was
16,891 bytes and the first page was 1,530 bytes. The first page deliberately
omits later results. Measurements vary with source, configuration and version.
