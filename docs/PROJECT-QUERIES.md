# Read project results in a batch

Use a marked project root for each connection. All requests in a batch use
that root. Requests cannot select another project, run tests, write source,
alter decisions or clear history.

```sh
srijika query capabilities --project ./shop
srijika query '[{"id":"summary.owners","limit":4},{"id":"tests.plan","selector":"src/price.mjs"}]' --project ./shop
srijika-mcp --project ./shop --profile queries
```

On the last connection call `srijika_capabilities` with `{}`. The result lists
operation IDs, the corresponding CLI command and MCP tool, whether the
operation supports batches, and the access enabled at startup. Pass this
argument to `srijika_query` and read `structuredContent.result`.

```json
{
  "queries": [
    { "id": "summary.owners", "limit": 4 },
    { "id": "tests.plan", "selector": "src/price.mjs" }
  ]
}
```

## Capability matrix

Use `srijika_query` for the following IDs. The CLI accepts the same array
as a single JSON argument. The source column identifies the corresponding
standalone command. Each query returns a focused view of that information.

| ID                  | Source                                       | Access                           | Result                                                                |
| ------------------- | -------------------------------------------- | -------------------------------- | --------------------------------------------------------------------- |
| `summary.owners`    | `summary check`                              | Project read                     | Current graph owners with node counts, independent of saved summaries |
| `tests.plan`        | `affected-tests`                             | Project read                     | Indexed tests for an optional selector, or all indexed tests          |
| `checks.report`     | `check --report` or `backend check --report` | Static inspection                | Bounded failure locations and original status                         |
| `decisions.list`    | `memory list`                                | Project read and decision access | Active visible decisions with freshness and optional selector filter  |
| `usage.totals`      | `usage show`                                 | Project read and usage access    | Recorded counters grouped by task, excluding per-event data           |
| `modules.inventory` | `module status` and `add --list`             | Project read                     | Versions, capabilities, ownership and supported actions               |
| `modules.plan`      | `module` lifecycle commands                  | Project read                     | Blockers and affected files or resources for a selected action        |
| `modules.evidence`  | `module impact` and `module extract`         | Project read                     | Selected dependency and ownership evidence                            |

Use these reads on React, browser, API and service workspace roots.
`checks.report` supports React with `profile` set to `code`, `visual` or
`all` (default), and standalone API roots without a profile. Check
`page.details.status` for failures even when the query itself succeeds.
`details.omitted` counts findings already omitted from the underlying
[check report](CHECK-REPORTS.md). Test planning never executes project code.
A fallback plan or withheld graph links require full verification.

## Inspect local modules

`modules.inventory` lists bundled capabilities for a managed API or service
workspace. A portable row reports the installed version from its ownership
receipt. Filter by exact module name with the optional `selector`.

Use an action and a project-relative selection for plans and evidence.
Examples include `install/settings`, `remove/settings`,
`extract/src/features/orders` and `install/orders.sjm`. Bundled plans also
accept `enable`, `disable` and `eject`. Dependency evidence is available for
`remove`, `eject`, feature extraction and local archive installation.

```sh
srijika query '[{"id":"modules.inventory","selector":"settings"},{"id":"modules.plan","selector":"remove/settings","limit":8},{"id":"modules.evidence","selector":"remove/settings","limit":8}]' --project ./shop
```

Read `page.details.blocked` before using a plan. Inspect further pages with
`nextOffset` and `revision`. If source or disclosure changes, start at offset
zero. Module queries omit source, SQL, credentials and approval IDs. They
use the same local planners as the lifecycle commands and reject `session`
and `ack`. Use the [local module guide](MODULE-COMMANDS.md) to review and
approve a write in the editor or CLI.

## Dedicated tools

The following IDs map to dedicated tools. Keep using their existing arguments.
The exact tool list depends on the marker, profile and host configuration.

| ID                   | CLI                          | MCP                          |
| -------------------- | ---------------------------- | ---------------------------- |
| `context.read`       | `context`                    | `srijika_context`            |
| `task.read`          | `task`                       | `srijika_task`               |
| `checks.project`     | `check`                      | `srijika_project_checks`     |
| `backend.preview`    | `backend generate --dry-run` | `srijika_preview`            |
| `workspace.graph`    | `workspace graph`            | `srijika_workspace_graph`    |
| `workspace.discover` | `workspace discover`         | `srijika_workspace_discover` |

For a multi-project registry use discovery and reconnect at a single marked
application or the complete service workspace. Mixed registries also support
the dedicated graph tool. Nested service backends cannot widen the root.

## Permissions and compatibility

The original default, `context`, `backend`, `code`, `studio` and `migration`
profiles retain their tool names. Clients using `--profile context` can still
call `srijika_task` directly without loading a group. With
`--profile discover --groups queries`, call `srijika_load_tools` with
`{"group":"queries"}` and refresh `tools/list` when ready. Clients that
never request this group receive no query tools.

Decision notes can contain private project details. Usage totals reveal
local activity. To permit one or both, supply `--query-decisions` or
`--query-usage` on the CLI invocation or MCP server command. These examples enable usage totals.

```sh
srijika-mcp --project ./shop --profile queries --query-usage
srijika query '[{"id":"usage.totals"}]' --project ./shop --query-usage
```

These switches default to off. A request cannot grant itself access.
Embedded servers can set `queryDecisions` or `queryUsage` and guard
`capabilities.read` and each individual operation with `authorizeQuery`.
The host may still deny a listed read. [Disclosure rules](DISCLOSURE.md)
also apply. A busy or changing local store can return `UNAVAILABLE`.
Retry after the writer finishes. Queries never acquire a writer lock.

## Pages and errors

Send 1–6 independent entries within 16 KiB of JSON. Match `results` by
zero-based `index`. An `ok: true` entry includes its ID and `page`.
Each ordinary page contains a revision, total, offset, next offset, items
and counts for withheld evidence and visible rows outside the page.
A shared graph avoids duplicate scans within one batch. Independent
operations can observe different snapshots.

- `limit` defaults to 20 and accepts 1–50. `bytes` defaults to 4,096 and
  accepts 512–8,192. This bounds the minified UTF-8 result entry including
  metadata, excluding transport and batch framing.
- Continue with `offset` set to `nextOffset` and the original `revision`.
  Stop when `nextOffset` is null.
- Use `session` and `ack` per query with the [retained page protocol](CONTEXT.md#reuse-retained-pages-in-a-session).
  Acknowledge the full `page` only. A missing or expired reference returns
  a complete page. MCP uses connection-local memory. An explicit CLI session
  uses the private disk cache. Omit both fields to avoid session storage.
  An embedded authorization callback requires a host-supplied
  `permissionRevision` for session reuse.

An `ok: false` entry includes a stable error code. Other entries still run.
The CLI exits nonzero for any failed read. A malformed batch returns
`INVALID_BATCH` without running entries.

| Code                  | Follow-up                                                |
| --------------------- | -------------------------------------------------------- |
| `INVALID_QUERY`       | Check fields, ranges and required continuation revision. |
| `DENIED`              | Review the host permission or use an allowed read ID.    |
| `UNSUPPORTED`         | Check the selected project kind.                         |
| `STALE`               | Restart at offset zero without the old revision.         |
| `BUDGET`              | Raise the byte budget for the next item.                 |
| `UNAVAILABLE`         | Check local project inputs or storage and retry.         |
| `PROJECT_UNAVAILABLE` | Check the root and marker, then reconnect.               |

## Compare one batch with successive reads

Run `SRIJIKA_QUERY_BENCHMARK=1 pnpm exec vitest run --project unit tests/unit/project-queries.unit.test.ts`.
The fixture uses a generated React project, a linked test, an active decision
and one usage sample. It compares identical result pages for all four reads
over an in-memory MCP connection. The initial serialized tool list was
20,079 bytes in both cases.

| Request pattern | Round trips | Total request and response bytes | Local elapsed time |
| --------------- | ----------: | -------------------------------: | -----------------: |
| Successive      |           4 |                            2,343 |             349 ms |
| Batched         |           1 |                            1,698 |             126 ms |

Bytes count minified tool names and arguments plus complete tool results,
excluding JSON-RPC framing. Timings include dispatch and project reads.
The batch ran second and benefited from a shared graph. Local timing
varies with filesystem and process caches.
