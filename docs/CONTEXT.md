# Source graph and focused context

[Preview disclosure settings](DISCLOSURE.md) before sharing context, diagnostics or local summaries.

Use [CLI 0.21.0](https://srijika.com/reference/backend_paths/#install-from-npm)
to trace changes across TypeScript, Go and Rust. The 0.11.0 baseline already
supports `srijika context` for TypeScript. The command reads local files without
starting the project or opening a database.

## Trace a change

Start from the root of a service workspace. Inspect a field before renaming it.

```sh
srijika context orders/field/note --depth 8 --json
srijika context "route:GET /api/orders"
srijika context file:apps/seller/app/page.jsx
srijika backend impact --node orders/field/note --direction downstream
```

If a directory contains multiple projects, run `srijika workspace discover .`.
Use `srijika context <selector> --project . --app <id-or-relative-path>` to choose
a marked app. For service workspaces use the workspace root and a workspace-relative
selector. See [workspace discovery](WORKSPACE-DISCOVERY.md).

For a version 3 registry, [trace across workspace roots](WORKSPACE-GRAPH.md)
to include public package consumers, mounted endpoints, generated clients
and database references.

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
typed client calls, local literal Fetch paths,
[bounded loopback requests](AFFECTED-TESTS.md#check-loopback-requests)
and named HTTP registrations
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

For named functions, methods, types and re-exports in a mixed workspace,
[look up a declaration and its callers](WORKSPACE-SYMBOLS.md). Symbol
pages include source positions and can include short excerpts on request.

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

## Trace an order through MCP

Use the 0.21.0 MCP server for the `target` and `view` options on
`srijika_backend_inspect`. To reproduce the example from a source
checkout, build the server and give an MCP client the following stdio command
from the repository root. The server waits for protocol messages.

```sh
pnpm --filter @srijika/mcp-server build
node packages/mcp-server/dist/cli.mjs --project examples/native-gateways
```

Select a service workspace at its root or a standalone API. A nested API cannot
expand the server's scope to a parent workspace. The server uses the saved
backend selection when available. The example registry has three targets.
Pass `typescript`, `go` or `rust` consistently, including on later pages.

### Find the owner and tests

Send these arguments to **srijika_context** to start from the shipping charge.

```json
{
  "target": "go",
  "selector": "orders/field/shipping_cents",
  "limit": 2,
  "bytes": 4096
}
```

Read `structuredContent.result`. Keep its `revision` for the following requests.
The field ID stays the same across languages. The revision belongs to this
target and source snapshot. To page, repeat the same tool and arguments with
`offset` set to `nextOffset` and the original revision. Stop at `null`. If the
revision has changed, start over. The default size budget is 16,384 UTF-8
bytes for the result. Choose 1,024 to 98,304 bytes. Increase the budget if one
item cannot fit.

Use **srijika_backend_inspect** with each of the following argument objects.
Replace `GRAPH_REVISION` with the returned 64-character digest.

```json
{
  "target": "go",
  "node": "orders/operation/quote",
  "view": "owner",
  "revision": "GRAPH_REVISION"
}
```

`owner.location` points into `quote.go` at the implementation of `Quote`.
`binding.location` points to its registration in `srijika.bindings.json`.
Built-in operations point to their resource declaration. Lines and columns
start at one. UTF-16 offsets start at zero with an exclusive end. Use the
locations to open local code. Inspection omits source bodies.

```json
{
  "target": "go",
  "node": "orders/field/shipping_cents",
  "view": "tests",
  "limit": 5,
  "revision": "GRAPH_REVISION"
}
```

Begin with the closest test covering the operation you intend to change.
Check the edge reasons before adding broader tests. The response includes up
to eight edges per path and the full `pathLength`. Inspect an intermediate ID
to continue longer paths. Go package dependencies can include neighboring
tests. The unmodified gateway sample has no linked tests for this field. An
empty list means no test was discovered. Run the service's normal contract
checks and declare any missing dynamic links. The
test in `tests/unit/backend-inspection.unit.test.ts` adds a test
in each language to show how selection works.

For a saved ownership violation, call **srijika_project_checks** with
`{"target":"go","profile":"code","file":"src/features/orders/operations/quote/quote.go"}`.
In service workspaces include `"app":"api"` and use a workspace-relative path.
Keep the checks revision separate from the graph revision. A diagnostic ID
identifies a finding. Read its location and check `blocked` before proceeding.

### Review a field edit

Request this preview with **srijika_backend_plan**. Use a disposable copy if
you want to apply the example.

```json
{
  "target": "go",
  "revision": "GRAPH_REVISION",
  "change": {
    "resource": "orders",
    "field": "shipping_cents",
    "flag": "filter",
    "enabled": true
  }
}
```

Review the file, range, before and after text, and affected tests. If approved,
send the same arguments to **srijika_backend_apply** with the returned
`planId` alongside `change`. The server rechecks the project, target and source.
An edit or a target change requires a new plan. Check the diff locally,
regenerate any derived artifacts and run the relevant tests. Review database
changes separately.

Only field flags and operation declarations support reviewed edits. Keep
handwritten handlers, permissions code and private helpers under direct source
control. Architecture-only projects expose a read-only dependency graph.
Inspection, checks and module previews never authorize writes. For a native
database setup, use the target-specific migration planner in the API folder.

### Compare the same field change

These are the measured UTF-8 byte counts for `JSON.stringify(structuredContent.result)`
on the unmodified example, with the requests above. The counts exclude the
transport envelope. They vary with project content.

| Target     | Context | Owner | Affected tests | Field plan |
| ---------- | ------: | ----: | -------------: | ---------: |
| TypeScript |    1287 |   791 |            273 |        413 |
| Go         |    1279 |   773 |            265 |        405 |
| Rust       |    1281 |   773 |            267 |        407 |

The same test query with linked fixtures returned 1,314 bytes for TypeScript,
1,684 for Go and 1,452 for Rust. Do not put secrets in public route names or connection metadata.

## Start with field owners

```sh
srijika context orders/field/note --limit 5 --json
srijika context orders/field/note --rank distance --depth 12 --json
```

For a field, the default `relevance` order promotes a matching implementation
and test, tests depending on a match, other matches and declaration owners.
Within a group the shortest path and then the ID break ties. Set
`rank: "distance"` in `srijika_context` or use the second command to browse
the original shortest-path order. Keep the same rank, depth and revision
when continuing a page.

A JavaScript or TypeScript property access, literal index, object key or
destructured name on an already reachable file is a hint. The reason says
“inferred” because unrelated objects can have the same key. Only the first
4,096 distinct names per file are considered. This hint stays outside the
exported graph. Computed keys, native code and custom runtimes can lack
evidence. Follow more pages, increase depth or select a caller directly.
Keep uncertain edges in review and run the full tests before release.

## Inspect the matching lines

A direct property match points to the first use of the field name in source order,
including the name inside a quoted key. Lines and UTF-16 columns start at one.
A test inferred from a dependency keeps its file location. The inference flag
still applies even when the position is exact.

```sh
srijika context orders/field/note --evidence --limit 3
srijika context orders/field/note --compact --evidence --bytes 4096
```

Choose `evidence: true` in `srijika_context` for the same result. Only use it
when local code may be shared with the recipient. A matching row can include
`evidence.confidence` set to `inferred` and up to three `matches`. Each match has
a line, column and an `excerpt` with the matching line and at most one neighbor
on either side. Each excerpt line carries its own starting column and up to
160 UTF-16 units. `evidence.truncated` flags further matches in the file.

The reader checks indexed JavaScript and TypeScript in workspace apps or the
`src`, `app`, `server`, `packages`, `test`, `tests` and `e2e` trees. It verifies the file
against the scan, rejects links and limits reads to 512 KiB per file and 32 MiB
in total. Hidden and credential paths are skipped. Lines resembling credentials
or URLs can be omitted. Review excerpts before sharing because the filter cannot
identify every secret. Graphs, default pages and cache entries omit excerpts.

## Limit the first read

CLI 0.21.0 selects JSON output for `--compact`, `--compact-v2`, `--tokens`,
`--budget`, `--evidence` and `--delta`.

```sh
srijika context orders/field/note --compact --tokens 500
srijika context orders/field/note --compact --tokens 1000 --bytes 4096
srijika context orders/field/note --tokens 2000 --json
```

Use `compact: true` and `tokens: 500` in `srijika_context` for the same
page. Compact rows keep IDs, source positions, relation, distance and any
inference flag. To see paths in a detailed page, repeat the original selector
without compact mode. Continue with the same options and the returned `nextOffset` and
`revision` as `--offset` and `--revision`. A null offset ends this search.
Check `depthLimited` before assuming it covered the whole graph.

The optional budget (1 to 98,304) uses the UTF-8 byte length of the entire
minified JSON result, including budget metadata, divided by three and rounded
up. It excludes trailing newlines, transport wrappers, tool definitions and
other conversation content. Actual tokenization varies by model and language.
The independent byte cap still applies. If one row cannot fit, increase the
limiting budget. Existing calls without these options keep the detailed format.

### Retry a row that does not fit

Use a source build whose `context --help` lists `--expand` and `--quality`
for these follow-ups. They were added after CLI 0.21.0.

The CLI and `srijika_context` name the binding caps, give the minimum estimated
tokens and UTF-8 bytes for the next complete result and suggest retry limits.
The estimate includes the selected encoding, offset, budget metadata, requested
evidence and quality section. It accounts for extra digits in the new token cap.
Keep the selector, format and other options fixed. A byte-only request has no
token metadata, so change only `--bytes` on that retry.
`workspace graph --compact` uses a token cap of 256 to 24,000 and includes
its final newline. Use `srijika_workspace_graph` with a qualified `node`,
`compact: true` and `tokens` for the same page and diagnostic in MCP.
No request raises a cap automatically. When no supported
page fits, try a compact format, omit optional evidence or select a closer node.

For example, the branching fixture below needs 151 estimated tokens and
451 UTF-8 bytes for its first Compact V2 row with token metadata. At 150
tokens the request fails and recommends `--tokens 200`. Exactly 151 works.

```sh
srijika context file:entry.ts --compact-v2 --limit 2 --tokens 150
srijika context file:entry.ts --compact-v2 --limit 2 --tokens 151
```

### Pick a task budget

```sh
srijika context orders/field/note --budget auto --compact-v2
srijika context orders/field/note --budget medium --tokens 900 --bytes 2200
```

Set `budget` in MCP or `--budget` on the CLI. Auto uses the total ranked matches
at the chosen depth, so it keeps the same cap across pages of a revision.

| Budget   | Estimated token cap | Auto selects it for  |
| -------- | ------------------: | -------------------- |
| `small`  |                 500 | Up to 5 matches      |
| `medium` |               1,500 | 6 to 20 matches      |
| `large`  |               4,000 | More than 20 matches |

An explicit `--tokens` overrides the named cap. `--bytes` independently limits
the serialized page. In the second example, 2,200 bytes is the tighter bound.
The result reports the selected `budget.size`, effective `budget.tokens` and
`budget.estimatedTokens`. Use provider records for billing and actual usage.

### Decode compact rows

Request `--compact-v2` or `compactV2: true` to receive `version: 2` and
`compact: true`. The MCP request version stays at 1. The target tuple contains
`[id, kind, file, line, column]`. Each item appends `relation`, `distance` and
an inference bit, followed by the optional evidence object. Replace a null
ID with `"file/" + file`. A 1 sets `inferred: true` and a 0 omits the flag.
Keep the other top-level fields unchanged and set the decoded version to 1.
The engine exports `encodeCompactContext` and `decodeCompactContext` for this
round trip. Estimated token counts describe the transmitted form.

For the Go example above, request `orders/field/shipping_cents` with `limit: 4`
and `target: "go"`. Compare `compact: true` with `compactV2: true`, continuing
at offset 4 with the same revision. These measurements use the minified
result without optional budget metadata.

| Offset | Compact bytes | Compact estimate | V2 bytes | V2 estimate |
| -----: | ------------: | ---------------: | -------: | ----------: |
|      0 |         1,027 |              343 |      731 |         244 |
|      4 |         1,046 |              349 |      791 |         264 |

### Expand one Compact V2 item

Keep the original selector, rank, depth, project and backend selection. Supply
the item's decoded ID and the original page revision. A later page works too.
The following example uses the branching fixture in
`tests/unit/project-context.unit.test.ts`. In the orders feature, `entry.ts`
imports `right.ts` and `left.ts`, which both import `leaf.ts`. Replace `REVISION`
with the digest from the first response.

```sh
srijika context file:entry.ts --compact-v2 --limit 2
srijika context file:entry.ts --compact-v2 --limit 2 --offset 2 --revision REVISION
srijika context file:entry.ts --expand file/apps/api/src/features/orders/leaf.ts --revision REVISION
```

In `srijika_context` send `selector`, `expand` and `revision`. The developer
engine exposes `readContextPath(root, graph, selector, expand, options)`.
The same shortest path and tie order as the detailed query select `left.ts`.
Each hop has its ID, relation, reason, source location and status. `declared`
identifies a reviewed connection, `observed` a source edge and `inferred` a
match such as a field-name hint. Add `--evidence` or `evidence: true` for
allowed field excerpts. A changed source or disclosure policy requires a
new first page. Request a path separately from sessions, deltas and quality.

| Request                                | UTF-8 bytes |
| -------------------------------------- | ----------: |
| First Compact V2 page                  |         457 |
| Second Compact V2 page                 |         391 |
| One path to `leaf.ts`                  |         653 |
| Detailed query with all three matches  |       1,578 |
| First Compact V2 page with `--quality` |         669 |

Measurements use minified JSON without the transport envelope or newline.
The fixture checks the same responses through the CLI and MCP.

### Inspect one layer at a time

This workflow requires a source build after 0.21.0. Check that `srijika --help`
lists `expand`. Existing `context` calls keep their original defaults. Start
the layered workflow at layer 1, which uses the same Compact V2 encoder and
returns the same bytes as `--compact-v2` with matching options.

| Layer | What the response adds                                                        | When it helps                      |
| ----- | ----------------------------------------------------------------------------- | ---------------------------------- |
| 1     | Compact V2 tuples, original target and graph revision                         | Identify a relevant item           |
| 2     | Relationship hops, directions, reasons, status and ownership                  | Find the path and who maintains it |
| 3     | Verified source spans and eligible short excerpts in hop order                | Locate the exact source            |
| 4     | New upstream dependencies and downstream callers, with uncertainty and limits | Explore beyond the selected path   |

Each expansion stands on its own. Request only the layer you need. The
revision and selected item ID identify the answer. Layers 3 and 4 do not
include a copy of the relationship report. There is no mutable “last page”
shared between terminals.

#### Run the example

In an empty scratch directory, create a SQLite workspace. The shell commands
below add a small dependency graph to the generated orders feature.

```sh
srijika backend workspace create shop --database sqlite --apps storefront,seller
cd shop
feature=apps/api/src/features/orders
printf "import './right';\nimport './left';\n" > "$feature/entry.ts"
echo "import './leaf';" > "$feature/left.ts"
echo "import './leaf';" > "$feature/right.ts"
echo "import './other';" > "$feature/leaf.ts"
echo "export const word = 'नमस्ते';" > "$feature/other.ts"

srijika context file:entry.ts --layer 1 --cache disk > page.json
item="file/$feature/leaf.ts"
srijika expand "$item" --page page.json --layer 2 --estimate
srijika expand "$item" --page page.json --layer 2 --tokens 200
srijika expand "$item" --page - --layer 3 < page.json
srijika expand "$item" --page page.json --layer 4 --deep-depth 2 --limit 10
```

Use the [decoded row ID](#decode-compact-rows). When a tuple starts with
`null`, prefix its file path with `file/`. The ID stays stable while the
underlying graph identity stays the same. A rename may change it. The
revision guards against reusing that ID with outdated evidence.

A saved page must be a complete Compact V2 response containing that item.
Choose a regular, unlinked file under the current directory or use
`--page -` for standard input. The CLI reads at most 96 KiB plus a line
ending. Do not commit saved pages. They contain project paths. To avoid
saving a page, pass its original selector and revision directly.

```sh
revision=$(node -p 'require("./page.json").revision')
srijika expand "$item" --from file:entry.ts --revision "$revision" --layer 2
```

Use the original project, selected app, search depth and rank. A page
supplies its own depth. Specify the original rank if you changed it. The
engine resolves identifiers against the current authorized graph. Saved
row labels and excerpts cannot grant access. Restart from layer 1 after
a stale revision. Nested exclusion rules apply before resolving ambiguous
filenames, ranking matches and calculating offsets. Add `--cache disk` to
each command for [local summary reuse](GRAPH-REUSE.md). Source evidence
is checked again. Use `--cache off` to avoid disk reuse.

#### Preview cost and choose a budget

Add `--estimate` to a layer request to receive just the layer number, UTF-8
bytes, estimated tokens, bytes per token and whether it fits. It computes
the proposed result locally. No source excerpt appears in the preview.
Use `--tokens` and `--bytes` to bound the result. The byte cap defaults to
16,384 and accepts 1,024–98,304. The token cap accepts 1–98,304. An expansion
that does not fit reports the minimum cost. Reduce the depth or page size
for layer 4. Layer 1 uses existing Compact V2 paging. Omit limits on the
preview when they would prevent even the preview from fitting.

These measurements use the example above with minified JSON, no transport
envelope or final newline, and one estimated token per three UTF-8 bytes,
rounded up. Provider billing uses separate measurements.

| Request               | Bytes | Estimated tokens |
| --------------------- | ----: | ---------------: |
| Detailed context      | 2,009 |              670 |
| Layer 1               |   600 |              200 |
| Layer 2 for `leaf.ts` |   545 |              182 |
| Layer 3 for `leaf.ts` |   449 |              150 |
| Layer 4 for `leaf.ts` |   868 |              290 |

The first response used 70.1% fewer bytes in this fixture. Requesting
all four layers would transfer 2,462 bytes before previews. When every
path is needed, a single detailed read may be cheaper.

#### Interpret each expansion

- Layer 2 selects the same path through `left.ts` as the detailed query.
  A declared owner comes from registered metadata. Structural inference
  identifies an application or feature scope. Conflicting or absent
  evidence can produce unknown ownership.
- Layer 3 uses one-based lines and columns and zero-based UTF-16 offsets.
  The end offset is exclusive. Excerpts cover at most 120 UTF-16 units of
  verified syntax. A withheld excerpt can retain an allowed location.
  Missing spans, whole-file ranges, links or stale source hashes can
  return `unavailable`. Request bodies and headers do not belong in excerpts.
- Layer 4 follows dependencies upstream and callers downstream. It omits
  the selected path's existing edges. Depth defaults to 2 (range 1–4).
  Limit defaults to 10 (range 1–40). Continue with `--offset` set to
  `nextOffset` at the same revision. A direction can examine at most 4,096
  edges. Each item array is bounded to 64 KiB. Check `restricted`,
  `depthLimited`, `traversalLimited` and `unresolved` even on the last page.
  Counts describe visible discoveries only.

In `srijika_context` pass `selector` and `layer: 1`. For layers 2–4 supply
the same `selector`, `revision`, `expand` (the decoded ID), and `layer`.
Use `estimate: true` for a preview. Layer 4 accepts `deepDepth`, `limit`
and `offset`. Keep sessions, delta receipts and the older field-evidence
flag separate from these calls.

### Check the scope of an answer

```sh
srijika context file:entry.ts --compact-v2 --limit 2 --quality
```

Set `quality: true` in `srijika_context` for the same report on a detailed,
compact or Compact V2 page. This example returns `analysis: "complete"`,
`coverage: {"included":2,"reachable":3}` and `omitted: {"before":0,"after":1,"budget":0}`.
`next` points to the file for `leaf.ts`. Up to three visible paths suggest
where to check gaps, continue a depth-limited trace or read the next match.

- `reachable` counts visible ranked matches at this depth, excluding the
  selector. `included` counts rows in the full page before any delta or
  session compression. `budget` is the part of `after` dropped by byte or
  token limits within the requested page size.
- `analysis` describes that scope independently of pagination. `empty`
  means zero matches with no known gaps. `incomplete` flags uncertain
  dependencies, a depth limit or restricted visibility. `restricted: true`
  gives no hidden names or counts. Run full verification in that case.
- `unresolvedImports` counts uncertain import sites for the selector and
  reachable matches. `missingDependencies` counts unresolved references
  and external handlers. A missing local import can count in both.
- With `--evidence`, `evidence` reports `current`, `none`, `truncated` or
  `unverifiable` for the page. With a prior `--delta` receipt, `receipt`
  reports `current`, `stale` after a revision change or `unverifiable` for a
  missing or mismatched base. Keep `--quality` on each delta request.
  An explicit stale `--revision` still fails.

The report shares the page's caps. Omit `--quality` to keep the original
response shape. To track local sizes across reads,
[enable recording for one checkout](USAGE.md#enable-recording-for-one-checkout).

### Check a saved page for changes

```sh
srijika context orders/field/note --compact --limit 5 --delta new
srijika context orders/field/note --compact --limit 5 --delta RECEIPT
```

Receipts require local storage. Omit `--delta` when using `--cache off` or `--cache clear`.
Save the first page and its `delta.receipt`. Replace `RECEIPT` with the
64-character digest. In MCP set `delta` to `"new"` or the returned digest.
Repeat the same selector, project, backend selection, page offset, rank,
depth, limits and output options. Omit an old revision when checking for
edits. A supplied revision still rejects stale requests. Use the current
`revision` and `nextOffset` to continue and keep a separate receipt per page.

- `fresh` returns a full page for a new request, a miss or a patch that would
  exceed the budget. Replace the saved page.
- `unchanged` returns empty `items`. Reuse the saved rows.
- `changed` returns added and edited rows in current page order. Walk
  `delta.order` from left to right. A number copies that zero-based index
  from the saved rows. A null consumes the next returned item.
  `added` and `edited` index the current page and `removed` indexes the saved
  page. Moving off the page counts as removal even if the file still exists.

Always use the new metadata and receipt. Page changes include inferred and
uncertain results. The private graph cache holds up to 32 snapshots per project
as hashes, without selectors, paths or source. Only `--delta` requests save
these snapshots. A null receipt means storage was unavailable. Use
`srijika context orders --cache clear` to clear the project's graph cache and
receipts.

### Reuse retained pages in a session

Sessions are optional for JSON context (including both compact encodings)
and the auto task profile. Each read still checks the current project, disclosure
policy and page budget. Omit both `session` and `ack` for ordinary full reads.
Existing `--delta` receipts work independently. Choose one protocol per request.

```sh
srijika context orders --compact-v2 --session review
srijika context orders --compact-v2 --session review --ack PAGE_HASH
srijika task orders --profile auto --session review
```

Use a session name of 1–64 ASCII letters, digits, underscores or hyphens.
In MCP, pass `session` and optionally `ack` to `srijika_context` or
`srijika_task` with `profile: "auto"` for tasks. Read `structuredContent.result`.
In the developer engine, pass a fifth argument such as `{session: 'review', ack}`
to `readContextPage` or `readTaskProfile`. Use `scope` to distinguish application
or permission boundaries beyond the project policy.

Keep the complete last page for each request. Only send `ack` when you have that
exact base. Compute it with `contextAcknowledgement(base)`, the lowercase hex
SHA-256 of UTF-8 `JSON.stringify(base)` with original key order, excluding the
CLI newline and any transport wrapper. A graph revision can be shared by many
pages and cannot acknowledge one. A stale explicit `revision` still fails.
Use the first page's current revision when paging through tasks.

- A normal page replaces your base. Expect one on first read, missing or
  mismatched acknowledgement, cache miss, expiry, or when a patch costs more.
- `session: "unchanged"` reuses the whole retained page after checking `base`
  against its digest.
- `session: "changed"` supplies current metadata in `page`. Walk `order` in
  sequence. Each number copies that zero-based base row once. Each null consumes
  one successive `page.items` row. Unused base indices in ascending order must
  match `removed`. An edit removes the old row and supplies its replacement.
  Replace `page.items` with the assembled rows and verify the digest against `result`.
  Budget metadata describes the reconstructed full page.

Use `restoreContextSession(response, base)` for these checks. On a dropped base
or failed check, discard the patch and retry without `ack`. Retain only the
successfully reconstructed page. Apply your source handling rules to retained
pages, including excerpts and decisions.

#### Retention and controls

Keys bind the canonical project and checkout identity, transport scope, session,
selector, resolved target, disclosure settings, requested evidence or decisions,
page options and encoding. Storage contains only digests and expiry times.
Each project retains up to 32 page records per store, each valid for 15 minutes
from insertion. Repeated acknowledgements do not extend that window. Expired
records are pruned on the next session access or explicit clear. Memory retains
up to eight projects per process.

- The CLI uses disk for session records by default. Its private files live under
  `.srijika-graph-cache/session-*.json` in an absolute `XDG_CACHE_HOME` or the
  home directory. Restarting with the same cache and base can reuse disk records.
  Concurrent processes replace files atomically. Lost updates cause full reads.
- The developer engine defaults to memory. MCP uses memory scoped to the server
  connection. A restart or reconnect requires a full page.
- CLI `--cache memory` keeps session records in the current process. `--cache off`
  skips session storage. `--cache clear` clears project sessions on disk and in
  this process and returns a full page. For tasks this option controls session
  storage. For context it also controls the graph cache and clear removes
  explicit receipts. Other running processes keep their own memory.

#### Transfer measurement

Run `SRIJIKA_SESSION_BENCHMARK=1 pnpm exec vitest run --project unit tests/unit/context-session.unit.test.ts`.
The fixture has 24 callers of one shared file and uses auto tasks at 1,500 tokens.
Each loop includes the initial full request and nine follow-ups. Every read
loads the current graph. The test checks exact reconstructed JSON on every
iteration. Counts cover minified response bytes, excluding transport framing.

| Ten reads                      | Fresh bytes | Memory session bytes | Fresh ms | Session ms |
| ------------------------------ | ----------: | -------------------: | -------: | ---------: |
| Unchanged                      |      17,720 |                2,645 |      226 |        239 |
| One file renamed per follow-up |      17,702 |                8,639 |      225 |        233 |

These local timings include acknowledgement and reconstruction for sessions.
They vary by machine. Both loops transferred fewer bytes and spent slightly
more local time checking pages.
