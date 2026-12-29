<img src="https://raw.githubusercontent.com/bestmaa/srijika-studio/main/apps/studio/src-tauri/icons/128x128.png" width="64" height="64" alt="Srijika Studio" />

Use the [connection profiles and task guide](https://srijika.com/reference/tasks/#start-mcp-with-fewer-tools) for generated projects. With `--profile discover --groups backend,code`, call `srijika_task` directly. Call `srijika_load_tools` with a permitted group and refresh the list before using that group. On an unmarked parent choose a project with `srijika_workspace_discover`, then reconnect at its root.

# Srijika MCP Server

For a coordinated upgrade, keep the existing project root and permissions. Pin the server to the same release as the CLI, restart your connection and check [available operations](https://srijika.com/reference/project-queries/). The [workspace guide](https://srijika.com/docs/workspace-upgrade/) covers project registration and local activity.

This stdio MCP server lets MCP clients understand, validate, plan,
and safely scaffold a CLI-first Srijika TSX project without Desktop Studio. It
also coordinates immutable-source React and Next.js App Router migration into a
distinct new Srijika target through the same canonical developer engine used by
CLI and editor adapters.

Node.js `>=22.13.0` is required. The npm package uses its declared runtime dependencies. The Srijika Studio plugin build is
separate and self-contained, including the TypeScript parser, so an installed
plugin does not depend on an ancestor repository `node_modules` directory.

```bash
npx -y @srijika/mcp-server --project /absolute/path/to/project
```

## Expand a compact result

Call `srijika_context` with a project selector and `layer: 1`. Keep the original `selector` and `revision`. Set `expand` to the decoded item ID and select `layer: 2` for a relationship, `layer: 3` for verified locations or `layer: 4` for callers and dependencies. Add `estimate: true` to preview the cost without returning the source. If the revision is stale, request a new first page. See [the example and disclosure limits](https://srijika.com/reference/context/#inspect-one-layer-at-a-time).

## Choose a tool profile

For a read-only task, start the installed server with a project marker at
the selected root.

```sh
srijika-mcp --project /work/shop --profile context
```

In a stdio configuration, add `"--profile", "context"` to the server's
`args` array. Embedded callers can pass `{ projectRoot, profile: 'context' }`
to `createSrijikaMcpServer`. Every profile retains documentation resources
and the read-only project tools available for that marker. A React or browser
root offers context and checks. A backend also offers offline preview.
An unrecognized root has no project tools.

| Profile          | Additional tools                                                                    |
| ---------------- | ----------------------------------------------------------------------------------- |
| `full` (default) | The four original groups and the same project checks as before                      |
| `context`        | None. No loader, file edits, migration commands or desktop controls                 |
| `backend`        | Inspect a backend and plan or apply reviewed edits, subject to backend availability |
| `code`           | Inspect and check a code project, scaffold reviewed structures and run owner tests  |
| `migration`      | Migrate an existing React project, including verification and target writes         |
| `studio`         | Desktop bridge operations, including document edits and history                     |
| `queries`        | Read-only capability list and batches with separate opt-ins for local state         |
| `discover`       | A session loader restricted to explicitly permitted groups                          |

For [independent project queries](../../docs/PROJECT-QUERIES.md), use
`--profile queries` or `--profile discover --groups queries`.
Discover `modules.inventory`, `modules.plan` and `modules.evidence` with
`srijika_capabilities`, then request bounded pages through `srijika_query`.
See [Inspect local modules](../../docs/PROJECT-QUERIES.md#inspect-local-modules) for
selectors, continuation and approval.
After loading the group, call `srijika_capabilities` and pass up to six
supported requests to `srijika_query`. Local decision notes and usage totals
require explicit server startup flags.

For a code-first React project, call `srijika_project_checks` with
`{"profile":"code"}` before loading any groups. Resolve ownership and
architecture errors and inspect `blocked` for adoption issues. The
`visual` profile checks TSX v1 visual compatibility for Studio. Use
`all` for both checks, and run the project's TypeScript check separately.
Load the `code` group for project inventory or reviewed structure edits.
Its existing `srijika_check_code_project` tool returns the combined strict
architecture and visual report, including `checks.code.passed` (full
architecture coverage), `checks.code.strictPassed` (managed ownership),
and `checks.visual.passed` (zero visual diagnostics). The aggregate
`passed` and `strictPassed` fields continue to represent both layers.

For a client that refreshes its tool list, permit groups at startup and
load them only when needed.

```sh
srijika-mcp --project /work/shop --profile discover --groups backend,code
```

1. Call `tools/list`. The `group` enum on `srijika_load_tools` lists the
   permitted choices. Discovery requires at least one distinct group.
2. Call `srijika_load_tools` with `{"group":"backend"}` to register the backend
   schemas for this connection. A missing backend marker prevents registration.
3. Refresh `tools/list` after the call completes. The server also sends
   `notifications/tools/list_changed`. Loading the same group twice is safe.
   To remove a group, start a fresh connection to a new server process.

Each allowed group can be enabled by the client. Only allow groups whose
operations you trust. For example, migration accepts source and target paths
and can build projects. For read-only review use `context`. If your client
caches schemas at startup, choose a fixed profile and reconnect. Invalid
profiles and missing, repeated or unsupported discovery groups fail at startup.

### Measure the tool list

On `examples/native-gateways`, a stdio check with the same project and server
returned 39 tools in the default profile and 3 in `context`. Discovery with
`backend,code` initially returned 4 and expanded to 7 after loading `backend`.
The read-only definitions took about 90% fewer bytes than the full list.

To compare versions, measure `Buffer.byteLength(JSON.stringify((await
client.listTools()).tools), 'utf8')` on each connection. This counts tool
definitions only. Initialization, resources, protocol framing and call
results are separate. Schema sizes can change between releases.

In a generated React project with a visual-only finding, both `.mcp.json`
and `.vscode/mcp.json` exposed 4 tools (18,112 bytes of definitions) before
loading `code` and 9 tools (21,024 bytes) afterward. The focused code
response remained 383 bytes after loading. The combined report took 763
bytes. These figures count UTF-8 serialized JSON and vary with findings
and project paths.

## Backend inspection and editing

For a service workspace, pass the directory containing `srijika.workspace.json`
or the standalone API directory containing `srijika.database.json`. The server exposes
`srijika_backend_inspect` for graph queries, `srijika_backend_plan` for the
source diff and affected tests, and `srijika_backend_apply` for a reviewed plan ID.

A standalone API with a binding registry can also be selected directly.
Set `target` to `typescript`, `go`, `rust` or `python` for a multi-target registry.
See the [Python example](https://github.com/bestmaa/srijika-studio/blob/main/docs/BACKEND_PYTHON_MCP.md)
for a worker trace and a reviewed edit to a shared resource.
Ask `srijika_context` for an order field and reuse its revision with
`srijika_backend_inspect`. Choose `view: "owner"` for the handler or
`view: "tests"` to page through affected tests. Projects with their own
architecture-only server expose read-only source dependencies. See the
[order walkthrough](https://srijika.com/reference/context/#trace-an-order-through-mcp)
for example requests, bounded response sizes and a reviewed change.

In a monorepo, run one server per declared application root. The generated root
`.mcp.json` names them `srijika-<project-id>` and passes a different explicit
`--project` value to each process. Aggregate discovery, architecture, and
Vite/Next owner-test verification use `srijika workspace` CLI commands; an MCP
server never guesses between application packages or widens its filesystem
boundary to the monorepo root.

For migration, use the `srijika_create_react_migration` → scan → deterministic
ownership plan → bounded immutable slice context → slice review → token-only
apply → slice verify → global verify → finalize flow. The source is never written;
equal, nested, overlapping, or symlink-aliased roots fail closed. Every applied
slice follows canonical owner/role obligations, includes source-to-target
traceability, and writes atomically inside the target. Review persists the exact
bounded payload and binds it to source, target, plan, and slice hashes; apply
accepts only the returned token. Review also supports expected-hash removal of
obsolete generated starter files. Scan, plan, and status use compact opaque,
query-bound paging, and status returns pending apply handles for interruption-safe resume.
Each slice advances only after zero Srijika diagnostics, architecture,
and engine-executed TypeScript and production build pass. Global verification
executes typecheck/build/test and snapshot-signs the results; caller-authored
statuses, receipts, routes, screenshots, artifact paths, and pass details are
rejected. For route/visual parity, the engine runs source and target apps at
distinct loopback ports. It prepares an isolated temporary source
copy and target runtime, derives routes, captures fixed-viewport DOM/redirect/error
and PNG evidence, applies fixed thresholds, and persists a snapshot-bound
manifest. Verify accepts only `target` and optional `includeInstall`; finalize
rebuilds the runtimes, reruns gates, and recaptures.

Browser parity requires Playwright and Chromium. This package declares
Playwright as an optional dependency; run `npx playwright install chromium` if
the engine reports a missing browser. Capture fails closed if either runtime is
unavailable.
Unsupported or ambiguous behavior remains blocking. Compatibility and adapter findings are planning hints only and cannot be reviewed or applied;
generic runtime ignores, wrappers, copied legacy trees, source dependencies,
open target graphs, and unowned target modules block completion. The read-only `srijika://docs/react-migration` resource is the
machine-readable contract. Review each source slice before implementing it. The migration and runtime resources use the adapter label `mcp`. Read migration responsibilities from `responsibility.mcp`. The bridge setup guide explains mixed-version connections and the override path at [Studio bridge and MCP](https://srijika.com/docs/studio-bridge/).

The create tool accepts optional `framework: "next-app-router"` to fail closed
unless the source is a Next.js App Router application. Without that selector,
the shared scanner detects React Vite/CRA or Next.js and returns the matching
framework inventory. Next route/runtime metadata is returned from the same
session used by CLI, VS Code, and Desktop Studio.

If slice context proves an inferred owner wrong, the bounded ownership-review
tool can correct canonical owner kind/name/path/role only before the first slice
review or apply. It recomputes the plan ID and SCC-atomic slices; it never
accepts caller-chosen target filenames.
Ownership review and slice context bind the exact current plan ID plus source
and target snapshots, so values from separate plan reads cannot be mixed.

The code-project tools are bounded to `--project`, use the shared Srijika developer
engine, refuse overwrite, and enforce the canonical Feature → Slot → Part contract.
Structure plans also support named `behavior-hook` and `store-slice` expansions;
the server derives owner-prefixed paths, reports every move/update, and applies
the reviewed one-time plan atomically without mixed flat/folder gateways.
Flat-to-folder migrations scan the complete bounded project TS/JS corpus so
imports outside the ownership roots are rewired too; unsafe entries, symlinks,
incomplete scans, stale sources, or budget failures abort before any write.
The read-only `srijika://docs/code-first-architecture` resource also defines the
strict shared composites accepted by every surface: `shared-ui` (pure UI plus
optional Types), `shared-widget` (required UI + Connector and optional runtime
chain), and `shared-capability` (no UI/Connector and at least one runtime layer).
Shared code never imports Features, consumers use only public shared boundaries,
freehand shared folders and noncanonical names are invalid, and runtime Shared
owner dependencies must remain acyclic. The resource also publishes the
`SRIJIKA4116` direct-child-UI boundary, `SRIJIKA4117` passive-Types boundary,
`SRIJIKA4118` framework-free Logic boundary, `SRIJIKA4119` computed-module ban,
`SRIJIKA4120` unresolved-project-alias boundary, `SRIJIKA4121` unresolved or
outside-root relative/project-source import boundary, strict UI external-runtime ban,
safe bounded custom architecture configuration, and emitted PROMOTE/SPLIT recommendation
semantics. Types are consumed only through `import type`/`export type` and never
contain or reference runtime values.
If the project omits its `architecture` block, canonical defaults apply. An
explicit block must declare exact profile `feature-slot-part-v1`; missing or
unsupported profiles fail closed. Generated validation reloads current config,
and VS Code/Studio exact-file previews use the canonical resolved planner
rather than hardcoded paths.
The complete config requires `sourceOfTruth: "tsx"` and a bounded `entry` ending
in the resolved UI suffix. Its optional architecture block exposes all twelve
root/directory/suffix overrides. Root `tsconfig.json` is parsed as JSONC; exact
or slash-delimited terminal `/*` `paths` aliases are authoritative, while
`extends`, nonempty `references`, and any explicit `compilerOptions.baseUrl`
are rejected. Empty references are allowed; Vite-only aliases are unsupported
unless declared in root `paths`. Configured suffixes are compared
case-insensitively and cannot overlap by suffix. The configured entry remains a
strict, counted UI source even outside the ownership roots. Config reads are capped at 64 KiB,
`tsconfig.json` at 1 MiB, and a validation/migration corpus at 4,096 sources,
32,768 entries, 4,096 directories, depth 32, 4 MiB per source, and 24 MiB total.
Studio live preview also follows the configured entry, UI suffix, and Connector
suffix. CLI watch uses one filtered recursive project-root watcher, reloads
config, observes config/tsconfig/entry/resolved roots and future-root ancestors,
and stays alive through temporarily invalid configuration until recovery.
The optional versioned `adoption.ownership` block adds bounded brownfield
managed/include/exclude paths, recognized legacy UI/Connector/Hook directories,
and explicit adopted owners. MCP inspection and checks return the same immutable
coverage/move/rewire plan as the CLI; `strictPassed` covers adopted owners,
while `passed` becomes true only for honest full-project adoption.
The same inspection and check path exposes source-only framework adapter
metadata for exact `next/link`, `next/image`, and explicitly registered local
presentation components. It never loads their implementations. App Router
server/client and serialization failures use stable `SRIJIKA5001`–`SRIJIKA5005`
diagnostics documented in
[`docs/NEXT_FRAMEWORK_ADAPTER.md`](../../docs/NEXT_FRAMEWORK_ADAPTER.md).
When Srijika Studio is running, the same server also exposes its authenticated
document, layout, preview, and history bridge tools.

## Read-only change review (schema version 1)

Start the server with the project directory containing its marker. For a
service workspace this is the parent of `apps`. For a React or browser project
use the directory containing `srijika.config.json` or `srijika.browser.json`.
Use an installed `srijika-mcp` executable with a stdio client.

```json
{
  "mcpServers": {
    "shop": {
      "command": "srijika-mcp",
      "args": ["--project", "/work/shop"]
    }
  }
}
```

Call `tools/list` after connecting. Without a project marker these tools stay
hidden so existing clients keep their original surface. Older servers without
the new names can still use their original project and backend inspection
tools. Reconnect after changing the project root.

### Input and output

All three tools accept `version: 1` (the default), `limit` from 1 to 100
(default 40) and zero-based `offset` (default 0). Each result is under
`structuredContent.result` and includes `version`, `documentation`, `total`,
`offset`, `items`, `nextOffset` and `truncated`. Results are limited to 96 KiB.
A rejected call has `isError` and a short text message. Inspect the versioned
input and output schemas in the tool list for field types.

| Tool                     | Inputs                                                                                                                                                                             | Result                                                                                                                                                                                                                    |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `srijika_context`        | Required `selector` for a resource, graph ID, route or file. Optional `revision`, `depth` (1-16, default 8), `bytes` (1024-98304, default 16384).                                  | Same JSON as `srijika context --json`, including target, owner, path, reason, source positions, related test IDs, graph revision and depth limits.                                                                        |
| `srijika_project_checks` | Optional `profile` (`all`, `code`, `visual`), `revision`, exact project-relative `file` with forward slashes. Set `app` to `api` in service workspaces.                            | Findings for saved sources with group, code, severity, message and location. The file filter runs after the project check. The revision identifies the filtered findings. Check `blocked` for unresolved adoption issues. |
| `srijika_preview`        | Required `kind` of `module` or `setup`. Module requests require `module` and optionally `ui` for a dashboard. Set `app` to `api` in service workspaces. Optional `expectedPlanId`. | Plan ID, driver, resources, warnings, module order and registration instructions. Items show file actions or recorded and proposed migrations. SQL and source bodies stay local.                                          |

Visual checks apply only to React projects. Previews require a backend.
The setup preview reads migration files offline. Recorded migrations might
still need applying to the selected database.

### Review checklist

- Start with `{"selector":"orders","limit":3}` in `srijika_context`.
  Follow each `nextOffset` using the same input and the first `revision`.
  If depth is limited, select a boundary node as a new target. Read all
  pages to collect related tests.
- Check the affected files with `srijika_project_checks`. Restart from the
  first page after changing the filter or receiving a stale revision error.
- Preview `{"kind":"module","module":"auth","app":"api"}` or
  `{"kind":"setup","app":"api"}`. Repeat with the original `expectedPlanId`
  on subsequent pages. Resolve conflicts and review local edits before applying.
- Compare against `srijika add auth --app api --dry-run --json` or
  `srijika backend setup apps/api --json` in the same workspace. Review the
  full diff and SQL locally. If the plan ID changed, repeat the review.
- Apply only through the corresponding reviewed CLI workflow, then rerun
  checks and related tests. These preview IDs cannot authorize resource edits
  through `srijika_backend_apply`.

## Focused search and live context

On a marked project call `srijika_focus` with `{"goal":"order status","tokens":900}`. Use a returned identifier and the same revision for a focused expansion. On a known selector, `srijika_context` accepts `{"selector":"orders","live":true}` for a shared compact read. The optional local service is started separately with `srijika live serve`. A missing service falls back to an independent read. See [live inspection](https://github.com/bestmaa/srijika-studio/blob/main/docs/LIVE-INSPECTION.md).

### Inspect product rules

Call `srijika_project_checks` with `profile: "code"` or `"all"`. A version 2 policy adds findings in group `product`. Each includes a rule code, line, column and a suggested fix. In a service workspace select `app: "api"` and use paths relative to the workspace. A file filter still includes configuration failures. Visual-only requests omit product checks.

Save changes before calling the tool. Reuse the returned revision for the next page and start again if the revision changes. A blocked or truncated check needs local review. A withheld finding retains its code but hides its path and guidance. The local editor shows the saved diagnostic. See [product profiles](../../docs/PRODUCT-PROFILES.md) for policy fields and [project checks](../../docs/PRODUCT-POLICY-CHECKS.md) for CLI examples.
