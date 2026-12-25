# Compare two workspace revisions

## Review Git changes in one checkout

Select a trusted project or a version 3 workspace, including a subdirectory
of a larger repository. Run these commands inside that project. The first
compares `HEAD` with its first parent. The second compares the two named
commits directly. The remaining examples inspect the working tree.

```sh
srijika change-context --commit HEAD --json
srijika change-context --commit HEAD --base HEAD~2 --json
srijika change-context --working-tree --json
srijika change-context --working-tree --untracked --base HEAD --project "./nested shop" --json
```

For the last example start in the parent of `nested shop`. Paths in the
result are relative to the selected directory. `base` and `commit` are
resolved local commit IDs. A first commit has a null base and lists its
files as additions. A missing shallow parent makes the report incomplete.
The command never fetches history.

With `--working-tree`, `commit` identifies the checked-out `HEAD` and
`workingRevision` identifies the selected file contents. `changes` separates
committed differences from an explicit base, staged changes since `HEAD`,
unstaged changes since the index and optional non-ignored untracked files.
One path can have several entries. Renames carry `previous` and `file`.
The graphs describe the baseline and final selected files. They do not
describe an intermediate staged version. When the working tree is compared
with an older base, disclosure rules from the base, checked-out `HEAD`
and current files all apply. Removing a rule locally cannot expose a file
excluded by the committed policy. Ancestor workspace rules still apply
when the comparison starts in a nested project.

Read `before` for previous owners, consumers and tests, especially after
a deletion. Inspect `plan.changedOwners`, `components`, `publicRoutes` and
the [recommended checks](AFFECTED-TESTS.md#plan-unit-integration-and-full-checks)
for possible effects. For two version 3 workspaces, `comparison.items`
separates observed breaking declarations from additions and unknowns.
For example, replacing `GET /shop/health` with `GET /shop/status` removes
the old route. The earlier graph can still identify a component fetching
it. Verify that consumer at runtime. See the
[contract checks](https://github.com/bestmaa/srijika-studio/issues/417)
and [cross-service context](https://github.com/bestmaa/srijika-studio/issues/422).

The command uses local Git metadata and private temporary copies, then
removes those copies. It leaves the checkout and index alone, disables
hooks and external diffs, and prints no patch or file contents. Current
and historical disclosure rules apply together. The review accepts up to
64 changed paths, with each tree limited to 8,192 regular files, 8 MiB
per file and 128 MiB in total. Custom filters, sparse inputs, links and
submodules are unsupported. Missing Git metadata, incomplete history and
withheld inputs can return status `incomplete` and exit code 1. A complete
report exits 0 even if it finds a break. Always check
`requiresFullVerification`. An incomplete comparison or an additional
page of findings calls for full verification.

Reproduce the nested Git fixture from the repository root with
`pnpm exec vitest run tests/unit/change-context.unit.test.ts`.

## Compare two local directories

Prepare two trusted local directories with version 3 workspace registries. Keep the app IDs stable between revisions. Changing an ID makes the old app disappear and introduces a new app. Run the command with the baseline first.

```sh
srijika workspace compare ./baseline ./candidate
srijika workspace compare ./baseline ./candidate --json --limit 20
```

The command reads each tree independently with the graph cache off. It never switches revisions, executes application code, installs dependencies, edits either tree or deletes files. A successful comparison returns exit code 0 even when it finds likely breaks. Check `totals` and `requiresFullVerification` in JSON before deciding how to proceed.

## Read a finding

Each finding identifies a subject, a graph node, a reason and a relative source location. Check `side` to see which tree contains the evidence. For a removal, the old graph can still show affected consumers after the new graph has lost their connection.

| Severity   | Example                                                                          | What to check                                                                                                |
| ---------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `breaking` | `kit::@demo/kit#load` now needs a second argument, `currency`.                   | Inspect imports, including callers that rename `load` to `read`.                                             |
| `breaking` | `catalog::orders/field/note` disappeared.                                        | Update clients that read the response or send this field.                                                    |
| `breaking` | `catalog::GET /catalog/health` changed to `GET /catalog/status`.                 | The old spelling is removed and the new route is additive. Check mounted paths and external clients.         |
| `additive` | `kit::@demo/kit#Order.memo` adds `memo?: string`.                                | Existing package callers can omit the field.                                                                 |
| `unknown`  | A consumer uses `Reflect.get(api, name)` or a handler registers a computed path. | Inspect runtime registration and run full verification.                                                      |
| `review`   | An internal module exporting `candidate` has no observed incoming module edge.   | Check entry conventions, side effects, configuration, plugins and external users before drawing conclusions. |

The `callers` list contains up to ten graph file IDs, including possible downstream tests. Named imports narrow the first hop where possible. Further hops follow dependency edges, so a file can appear even when a particular function never runs. The list cannot enumerate external consumers. An empty list on a public entry point says nothing about whether it is used.

`reachability` distinguishes `static`, `entry-point`, `unknown` and `manual-review`. A known signature break can have unknown reachability. If `callersTruncated` is true, or if either graph has unresolved references, verify the whole workspace. A review candidate is never a deletion recommendation. The scanner skips declared package entry files, conventional entry filenames and tests, and suppresses review when it detects incomplete graph coverage, package entry coverage, syntax errors or dynamic references.

## Coverage and limits

- Routes use the observed method, mount and path spelling. Managed API fields and operations follow the existing public contract checks, including strict response shapes. A new response field can therefore count as breaking. Optional additions to a declared action input can be additive.
- Package names and subpaths come from the registry's package projects and their manifests. The comparison resolves static aliases and re-exports through the graph, including cycles. It compares explicitly typed primitive values, simple functions and flat object types with primitive properties. It treats changes to field optionality conservatively because a type may have both readers and writers.
- Conditional exports, unresolved re-exports, reflective access and unsupported signatures such as generic functions can produce `unknown` findings even on identical trees. Inferred types, runtime behavior, external dependencies and arbitrary framework conventions need separate verification. The in-memory compiler sees only indexed scripts and graph resolutions.
- Each tree allows up to 4,096 indexed scripts, 16 MiB of script text and 8,192 public symbols. The comparison stops above 16,384 findings. A page defaults to 40 items and accepts a limit from 1 to 100, with an 80 KiB item budget and a separate caller traversal budget.
- `before` and `after` identify the graph revisions. For another page, pass `--offset` with the returned `nextOffset` and `--revision` with the combined `revision`. If either revision changes, restart at the first page. A null `nextOffset` ends the report.

## Reproduce the paired comparison

From the repository root with dependencies installed, run the following test.

```sh
SRIJIKA_COMPARE_BENCHMARK=1 pnpm exec vitest run tests/unit/workspace-compare.unit.test.ts
```

The fixture creates a catalog API, a client and a package in each tree. The six seeded breaks are a removed field, a changed route, an extra required parameter, a formerly optional property becoming required, a renamed export and a removed package subpath. An unchanged cyclic re-export and a function body edit serve as controls.

On Linux under WSL with Node 24.19.0, the median of five uncached comparisons was **174.18 ms**. Each run included both graph scans, signature resolution and the first report page. The test found **6 of 6** expected breaks with **0 extra breaking findings**, 3 additions and 1 unknown because the client still requested the removed route. No manual candidates appeared on that pair. Comparing the baseline with itself yielded one manual candidate and no changes or unknowns. These counts describe the seeded fixture only.
