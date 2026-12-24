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
