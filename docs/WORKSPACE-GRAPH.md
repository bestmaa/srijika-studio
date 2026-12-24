# Trace a change across workspace roots

Run `srijika workspace graph` from a version 3 registry to follow a public
contract through packages, frontends and tests. The command reads saved
sources. It runs no application code, opens no database and writes no cache
files. Use [workspace discovery](WORKSPACE-DISCOVERY.md) to check registered
roots before inspecting them.

## Example with two APIs

Consider this existing repository. Each API declares an `orders` resource
with a public `note` field and a list operation at `GET /api/orders`.

```json
{
  "version": 3,
  "apps": [
    {
      "id": "north",
      "kind": "api",
      "root": "north/api",
      "mount": "/north",
      "databaseRef": "inventory"
    },
    {
      "id": "south",
      "kind": "api",
      "root": "south/api",
      "mount": "/south",
      "databaseRef": "inventory"
    },
    { "id": "shared", "kind": "package", "root": "lib/shared" },
    { "id": "shop", "kind": "react", "root": "apps/shop" }
  ]
}
```

The package `lib/shared/package.json` declares
`{"name":"@shop/shared","exports":{".":"./index.js"}}`. Its `index.ts`
re-exports `load` from `./load.js`. The implementation in `load.ts` calls
`fetch('/north/api/orders')`. In the shop, `src/List.ts` imports
`@shop/shared` and `src/List.test.ts` imports `./List.js`. A separate
`src/Other.test.ts` calls `fetch('/south/api/orders')`.

```sh
srijika workspace graph . --json
srijika workspace graph . --node north::orders/field/note --limit 4 --json
srijika workspace graph . --node south::orders/field/note --json
```

The north trace reaches `north::orders/contract/list`,
`shared::request/load.ts#1`, `shared::mixed/export/.` and
`shop::file/src/List.test.ts`. The south trace reaches
`shop::file/src/Other.test.ts`. Sharing the `inventory` database reference
makes the other database owner visible without merging either API's fields.
Check both owners before a database migration. The reference contains no
connection details and implies no table-level mapping.

Connect the context profile to the same registry root. Call the read-only
MCP tool `srijika_workspace_graph` with

```json
{ "node": "north::orders/field/note", "limit": 4 }
```

Read the page from `structuredContent`. The first page has four nodes and
`nextOffset: 4`. Repeat with the same node, `offset: 4` and the returned
`revision`. The CLI takes `--offset 4 --revision <hash>`. Continue until
`nextOffset` is null. Start over after an edit. Omitting `node` lists the
entire graph, including unresolved calls outside a focused trace.

## Graph schema version 1

The registry and graph have independent versions. CLI JSON and MCP pages
use the following fields.

| Field                      | Meaning                                                                                              |
| -------------------------- | ---------------------------------------------------------------------------------------------------- |
| `version`, `revision`      | Graph format 1 and a digest of the registry, indexed inputs and graph evidence.                      |
| `requiresFullVerification` | A workspace-wide warning. If true, run the full suite even if this page lists tests.                 |
| `nodeCount`, `edgeCount`   | Counts for the complete selection before paging.                                                     |
| `offset`, `nextOffset`     | Zero-based cursor over nodes followed by edges, with 1–100 items per page and an 80 KiB item budget. |
| `items`                    | Nodes ordered by qualified ID, then edges by consumer, dependency and source location.               |

A node has `id`, `app`, `kind`, `label` and `location`. IDs use
`<registry-id>::<local-id>`. A nested service keeps its local graph and
workspace-relative paths under one registry ID. Examples include
`north::orders/field/note`, `north::orders/contract/list` and
`shop::file/src/List.ts`. Additional local IDs include `mixed/root`,
`mixed/database`, `mixed/manifest`, `mixed/export/.`,
`mixed/export/./subpath` and `mixed/unknown/<digest>`.

An edge has `from` (consumer), `to` (dependency), `kind`, `reason`,
`certainty`, `location` and `revision`. A trace follows edges in reverse,
visits each ID once and preserves cycle edges. Locations give a
workspace-relative `file`, one-based `line` and `column`, plus optional
zero-based UTF-16 `start` and exclusive `end` offsets. Use the field,
contract and export nodes to inspect their declarations at the same
revision. Edges identify the corresponding use or declaration.

| Edge kind  | Evidence and limits                                                                                                                                                                       |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `local`    | Existing dependency graph within one registered root. Private field IDs are excluded.                                                                                                     |
| `package`  | Literal JavaScript or TypeScript import or re-export to a unique registered package name and explicit string `exports` entry or `main`. Unexported subpaths cannot link to private files. |
| `endpoint` | Fetch method and path matched against each API or service mount plus the registered route. An omitted mount means the original path.                                                      |
| `client`   | A saved `client.ts` or `client.mjs` matches the generated public client byte for byte. Includes every public operation the client exposes.                                                |
| `database` | Registry reference, resource declaration or matching reference on another root.                                                                                                           |
| `unknown`  | A dependency needs review, with its source location when available.                                                                                                                       |

`observed` records a direct source or registry relationship. `inferred`
covers derived matches such as a generated client or mounted route.
`unknown` requires full verification. Ambiguous matches, dynamic imports or
requests, stale clients and inaccessible package entries can all widen the
plan. Browser projects, architecture-only backends and native language
targets have limited cross-root coverage and require full verification.
The scanner does not resolve installed dependencies, arbitrary wrappers or
runtime routing. A clear graph alone cannot prove a symbol unused or
replace release checks.

## Compare a package refresh with a clean scan

Run the synthetic fixture from the source repository.

```sh
SRIJIKA_GRAPH_BENCHMARK=1 pnpm exec vitest run tests/unit/workspace-graph.unit.test.ts
```

The fixture adds 40 small modules to the four roots above, then changes
only `load.ts` to request the south API. On Linux with Node 24.19.0 the
cold scan took 148 ms, the refresh took 147 ms and a clean scan took
145 ms. The refresh reused 45 script summaries while checking saved
content again. It produced the same revision, 77 nodes, 57 edges and
10 north trace IDs as the clean scan. Before the edit the north trace had
16 IDs. The list test moved to the south trace. Timings vary with load.
The test checks graph equality and impacted IDs independently of timing.
