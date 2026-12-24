# Plan a change and keep project decisions

## Start with one field

Use Node.js 22.23.4 or newer and [install the CLI](BACKEND_PATHS.md#install-from-npm).
Create a disposable workspace, or change into an existing service workspace.

```sh
srijika backend workspace create shop --database sqlite --apps seller
cd shop
srijika task orders/field/note --tokens 600
srijika task "route:GET /api/orders"
```

A brief is a read-only JSON result. Start with the target file, line, column
and owner. Read the warnings, then review the contract, client, test and
other connections in `items`. A matching name marked `inferred` may refer
to another object. Check the source with [field evidence](CONTEXT.md).
No application code or tests run when preparing the brief.

- `verification: "selected"` means the [test planner](AFFECTED-TESTS.md)
  found related tests without unresolved connections. Check the total test
  count before assuming the first page is complete.
- `verification: "full-suite"` means run all project tests. For example,
  an unresolved request, a filtered path or missing test coverage can
  prevent a complete selection. Review each warning even if tests appear.
  For a [loopback request](AFFECTED-TESTS.md#check-loopback-requests), check
  every possible path and method at the reported Fetch location.
- `depthLimited` means connections extend beyond eight steps. Use an item
  ID as a new selector. The planner follows test callers independently.

When `nextOffset` is a number, repeat the same task with that number in
`--offset` and the returned task `revision` in `--revision`. Continue until
`nextOffset` is null. Repeat the first page after edits or changes to the
included decisions. A context page and a task use different revisions.

The default is 1,500 estimated tokens. Set `--tokens` to 256–16,384. Each
page contains up to 100 items. Its serialized JSON occupies at most three
UTF-8 bytes per budget unit, excluding the transport envelope and newline.
A large first item needs a larger budget. Provider tokenization varies.

## Pack a task automatically

Use the auto profile to rank and pack a task as compact v2 facts. The default
task brief remains version 1. The auto profile picks 500 estimated tokens for
up to five rows, 1,500 for up to twenty, and 4,000 for larger tasks. Override
that budget with `--tokens 256–16384` and cap rows with `--limit 1–100`.

```sh
srijika task orders/field/note --profile auto
srijika task orders/field/note --profile auto --tokens 900 --limit 20
srijika task orders/field/note --profile auto --tokens 2500 --offset "$NEXT_OFFSET" --revision "$REVISION"
```

Use the same selector, project scope and source excerpt setting on every page.
Set `NEXT_OFFSET` and `REVISION` from `nextOffset` and `revision` in the response.
A non-null `nextOffset` identifies the first remaining row. If the page supplies
`requiredTokens`, retry that offset with at least that many tokens. Changes to
the graph, disclosure policy or source excerpt setting require a fresh first
page.

In a connected MCP client, call `srijika_task` with
`{"selector":"orders/field/note","profile":"auto"}`. Read
`structuredContent.result`. A follow-up call may look like this. Substitute
the actual revision and offset from the response.

```json
{
  "selector": "orders/field/note",
  "profile": "auto",
  "tokens": 2500,
  "limit": 40,
  "offset": 18,
  "revision": "<revision from first page>"
}
```

- Review warnings and required tests first. `verification: "selected"` means the
  page contains every required test. With `"continue"`, collect the complete
  test list of length `tests` from pages with the same revision, or run the full
  suite. With `"full-suite"`, run the full suite even when the brief lists
  relevant tests.
- Compact graph rows have eight values in the same order as
  [compact context](CONTEXT.md#decode-compact-rows). A null ID expands to `file/` plus the
  file path. Warnings use `["warning", message]`, tests use `["test", file]`, and
  local decisions use `["decision", id, note, staleFlag]`.
- `omitted` counts prepared rows outside this page by category.
  `omitted.withheld` counts graph records unavailable under the current
  disclosure rules. A larger budget can recover omitted rows. If
  `depthLimited` is true, select a closer graph ID to follow deeper connections.
- Use `--evidence` or `"evidence": true` with a field selector to append
  `["excerpt", factId, evidence]` rows after graph facts. Excerpts are bounded
  to the first eight ranked candidates with matching source references and
  respect the same disclosure policy as context. For a named declaration in
  a mixed workspace, use [symbol context](WORKSPACE-SYMBOLS.md).

The serialized result stays within three UTF-8 bytes per token, including
budget and omission metadata. The MCP transport envelope is measured
separately.

### Compare packed and legacy tasks

After building the CLI and MCP package, run the comparison from the repository
root. It uses the [small and large release fixtures](RELEASE_TASK_COST.md) and
checks every decoded row, including test paths and caller locations.

```sh
pnpm cli:build
pnpm --filter @srijika/mcp-server build
node --experimental-strip-types packages/mcp-server/benchmarks/task-cost/task-packing.ts
```

On Node.js 22.23.4 under WSL2 on a Ryzen 7 8700G, both profiles returned all
ten field task rows and the one sparse test task row. No dependencies were
missed relative to the legacy results. Each run took one page. The table gives
legacy and auto results in that order.

| Task        | Transport |   UTF-8 bytes | Estimated tokens |      First ms | Repeat median ms | Repeat p95 ms |
| ----------- | --------- | ------------: | ---------------: | ------------: | ---------------: | ------------: |
| Small field | CLI       | 1,839 / 1,210 |        613 / 404 | 455.7 / 476.8 |    452.7 / 467.4 | 462.3 / 479.2 |
| Small field | MCP       | 1,963 / 1,334 |        655 / 445 |   78.6 / 71.8 |      32.0 / 32.8 |   35.0 / 35.1 |
| Sparse test | CLI       |     388 / 481 |        130 / 161 | 452.8 / 472.3 |    454.5 / 456.8 | 467.9 / 467.3 |
| Sparse test | MCP       |     512 / 605 |        171 / 202 |   72.0 / 72.5 |      31.8 / 31.0 |   36.2 / 35.9 |
| Large field | CLI       | 1,839 / 1,210 |        613 / 404 | 650.7 / 628.9 |    654.9 / 610.6 | 665.7 / 612.6 |
| Large field | MCP       | 1,963 / 1,334 |        655 / 445 | 256.2 / 250.2 |    163.6 / 168.0 | 175.7 / 179.6 |

The compact representation saved 629 bytes on the field tasks. The sparse task
grew by 93 bytes because budget and omission metadata outweighed the small row
savings. CLI times include process startup. MCP repeats use the same connection.
The p95 is the maximum of five repeats. Token estimates round bytes divided by
three up and include the tool response envelope for MCP. Client-reported model
usage was unavailable.

## Choose the right root

Use [workspace discovery](WORKSPACE-DISCOVERY.md) from an unmarked parent
and pass `--project . --app api` for a discovered API. For a managed service
workspace choose the workspace root to include dashboards. When a standalone
API declares several runtime targets, supply `--target` to both task and
memory commands. From the repository root, try the Go implementation.

```sh
srijika task src/features/orders/operations/quote/quote.go --project examples/native-gateways --target go
```

## Save a decision locally

From the shop workspace, record a short, non-sensitive project decision.

```sh
srijika memory save orders/field/note --note "Keep existing receipts readable after renaming this field."
srijika memory list orders/field/note
srijika task orders/field/note --memory
srijika memory list
```

Copy the full ID from the list and run `srijika memory forget <id>`.
Decisions belong to one canonical project path and graph selection. A
changed graph marks a decision stale, even when a different file changed.
Check the reasoning before using it again. Save a replacement, then forget
the obsolete record. If a field was removed, list the whole project or use
the original graph ID. If the graph cannot load, a null stale value means
freshness is unknown.

The CLI stores up to 32 one-line notes of 500 characters each outside the
checkout, under `.srijika-memory-v1` in an existing absolute
`XDG_STATE_HOME` directory or your home directory. Files are plain text
JSON. Keep the directory private. Never enter secrets, personal details,
source excerpts or credentials. The CLI blocks some common patterns and
your shell may retain command history. No conversation is recorded.
Retrieval requires an explicit memory command or `task --memory`. The MCP
task tool has no option to read, save or delete these records.

## Start MCP with fewer tools

New React projects, workspace initialization and service workspace creation
accept `--mcp-profile discover|context|full`. Existing connection files
are unchanged when you upgrade the CLI. After creating a project, open the
generated MCP configuration and review the executable and arguments before
starting the server. For an existing connection keep the absolute project
path and use the [matching package](STUDIO_PLUGIN_ARCHITECTURE.md).

| Profile                                  | Behavior                                                                                                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `discover` (default for new connections) | List tools, call `srijika_load_tools` with one permitted group, then list again. Generated React connections allow `code`. Service workspaces allow `backend` and `code`. |
| `context`                                | Keep read-only inspection, checks and applicable previews.                                                                                                                |
| `full`                                   | Register the traditional groups immediately for clients that cannot refresh their tool lists. A standalone server with no profile retains this default.                   |

For example, run `srijika create shop-ui --mcp-profile context` to generate
a read-only connection. To enable discovery on an existing service, append
`--profile discover --groups backend,code` to its MCP server arguments.
Only use `--groups` with discovery. Reconnect after changing a profile.

On an unmarked parent use `srijika_workspace_discover` with the context or
discover profile, then reconnect to the selected root. On a project call
`srijika_task` with `{"selector":"orders/field/note","tokens":600}` and
read `structuredContent.result`. For later pages pass `offset` and
`revision` with the same selector and optional language `target`.
