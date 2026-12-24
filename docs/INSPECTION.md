# Build and inspect a small feature

This walkthrough accompanies [roadmap #285](https://github.com/bestmaa/srijika-studio/issues/285).
Use `@srijika/cli@0.20.0` or a local build. The commands below assume a
trusted checkout and a shell with the built CLI on its path. To build in the
repository, run `pnpm install --frozen-lockfile` and `pnpm cli:build`. Use
`node packages/cli/dist/cli.mjs` in place of `srijika` from the repository
root. To install the development build in a generated workspace, follow
[the packaged example](STRICT-VERIFICATION.md).

## From an empty folder to a reviewed feature

1. Generate an API, admin and seller application together. Check the
   [strict options](STRICT-WORKSPACES.md) and [dashboard setup](STRICT-DASHBOARDS.md).
2. Review a [feature set](FEATURE-SETS.md). The restaurant selection brings in
   permissions, inventory, notifications and two local ledgers. Review provider
   requirements and SQL before applying. Use the exact plan ID for this workspace.
3. Review the [resource workflow](RESOURCE-WORKFLOW.md) again after installing
   modules. A separate plan ID protects generated output. Use `--headless`
   for a separate consumer without an editor.

```sh
srijika backend workspace create shop --database sqlite --apps admin,seller --strict
srijika features restaurant --project shop --app api --json
srijika features restaurant --project shop --app api --plan-id "$FEATURE_PLAN"
srijika backend workflow shop/apps/api --json
srijika backend workflow shop/apps/api --apply "$WORKFLOW_PLAN"
srijika backend workflow shop/apps/api --verify
```

Set each shell variable from the preceding review. These six commands include
two explicit decisions. Run database setup separately after reviewing the
[migration and environment guide](BACKEND_DATABASE_SETUP.md). Install the app
dependencies before `srijika workspace check shop --strict`. For Go, Rust,
Python, direct dispatch or an independent seller, see the
[verification matrix](STRICT-VERIFICATION.md).

## Follow a change

Start with a [project summary](PROJECT-SUMMARY.md). Keep design decisions
outside its generated folder. Read only the relevant part of the graph at
first and expand it when the dependencies or tests are unclear.

```sh
srijika summary refresh --project shop
srijika context orders/field/note --project shop --compact --tokens 500
srijika context orders/field/note --project shop --cache disk --stats --record
srijika affected-tests orders/field/note --project shop --json
srijika usage show --project shop --format html > usage.html
```

- Review [matching evidence, paths and continuation](CONTEXT.md) before an
  edit. A matching property name is a hint. For a long-running connection,
  [start with the context profile](../packages/mcp-server/README.md).
- Use [cache counters](GRAPH-REUSE.md) to distinguish source reuse from
  compiler diagnostics. Use `--cache off` to check a fresh result.
- Inspect the [test plan](AFFECTED-TESTS.md) before executing trusted tests.
  Only pass `--runner node` for compatible tests. Dynamic requests or a
  missing test can produce a fallback and exit status 1. A fresh template
  may have no tests for the selected field. Use your complete suite then.
- [Local usage reporting](USAGE.md) is opt-in. Only the recorded read appears
  in this example. The HTML file is local. Unavailable prices remain blank.

For a release-to-release comparison on deterministic small and large fixtures,
see [task cost and correctness](RELEASE_TASK_COST.md).

## Reproduce the comparison

Run `pnpm test:inspection` from the repository root. It measures the engine
inside a running test process, then packs the CLI, installs it into an isolated
directory, checks its bytes, and invokes it in new processes. The package
installation needs registry access. The command cleans the temporary project.

The fixture creates one SQLite menu resource, a row type, 80 card consumers,
a pricing implementation and two test files. The targeted change adjusts a
price multiplier. The fixture checks that the selected test and implementation
appear early and that the result after editing matches a clean graph.
It executes the selected test file and both indexed test files. The separate
packaged workspace rehearses the six commands above. The temporary test
automatically uses its own fresh plan IDs. Review real changes yourself.

### Recorded run

Node.js 24.19.0, pnpm 11.18.0, Linux 6.18 under WSL2, Ryzen 7 8700G.
The source checkout used 99 nodes, 109 edges and 92 reachable results for
`menu/field/price_minor`. The package still reported its development baseline
version, 0.13.0. These are local observations. Disk, processor load and the
project shape affect timings.

| Response for the same field                  | UTF-8 bytes | Estimated tokens |
| -------------------------------------------- | ----------: | ---------------: |
| Entire graph, minified                       |      38,218 |           12,740 |
| Detailed page in distance order              |      14,842 |            4,948 |
| Detailed page in relevance order             |      14,945 |            4,982 |
| Compact page limited to 500 estimated tokens |       1,490 |              497 |

The compact page included seven results and used 90.0% fewer bytes than the
distance-ordered page. This met the 80–95% reduction target on the fixture.
The pricing file fell outside the first five results in distance order.
The relevance order returned both pricing and its test in the first five.
Reordering alone slightly increased the detailed page size. Compact output
omits full paths and reasons. Further pages cost additional reads.

Estimates round UTF-8 bytes divided by three up to the next integer. These
numbers exclude conversation history, tool definitions, retries and output
from the model. They cannot predict a bill.

| Inspection                                            | Elapsed time |
| ----------------------------------------------------- | -----------: |
| In-process clean read with reuse off                  |     162.8 ms |
| In-process median of seven warm reads                 |      80.4 ms |
| In-process after editing pricing                      |      89.3 ms |
| Packaged CLI, new process with reuse off              |     475.1 ms |
| Packaged CLI, new process with a populated disk cache |     429.0 ms |

Before batching, the same seven-read test had a median of 321.4 ms. Bounded
parallel reads and a shared in-memory source snapshot reduced that median
to 80.4 ms (range 77.7–81.9 ms). The graph reused all 85 eligible source
summaries on repeat reads and 84 after the edit. This counter covers source
summaries only. The in-process read met the 100 ms target. A fresh CLI process
still exceeded it, including 132.9 ms spent inspecting the disk-cached graph.
The packaged timing includes process startup and opt-in local recording.
Use the measurements as a starting point and repeat with representative
sources and a complete release check.
