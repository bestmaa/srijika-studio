# Review progress and resume a goal

Use the [local goal journal](PROJECT-GOALS.md) to check what still needs evidence. The report reads the current checkout, disclosure policy and private history. It does not run checks, probe devices, reserve funds or change a goal.

```sh
srijika goals progress --project . --json
srijika goals progress orders receipt --limit 1
srijika goals progress orders receipt --offset 1 --page-revision "$PAGE"
```

Omit IDs for all visible goals or supply up to 32. IDs are deduplicated. Results follow journal creation order. Each page includes the same totals for the selected goals. Use `nextOffset` and the returned `pageRevision` until the offset is null. Restart from the first page after a change. The default limit is 10, the maximum is 32 and the JSON result is capped at 8192 bytes. Use the separate `revision` field for checkout-bound actions.

## Interpreting the result

A criterion is identified by its goal ID and position in the original list. Checkpoints, retries, shared dependencies and repeated selections add no extra credit. Two different goals can independently require the same review. Inspect `srijika goals status` locally for the text of each criterion and its corresponding proof. The report omits free text, raw history, paths and proof contents.

| Criterion   | Meaning                                                                                                                         |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `manual`    | The operator recorded a proof reference at the current revision.                                                                |
| `tested`    | A trusted host also linked that exact criterion and proof to a reviewed, passing integration report for this checkout revision. |
| `remaining` | No current confirmation, or a dependency lacks accessible current verification.                                                 |
| `stale`     | The recorded verification belongs to a previous checkout revision.                                                              |
| `cancelled` | Removed from outstanding work and excluded from verified counts.                                                                |

`verified = manual + tested`. Stale criteria are included in `remaining`. The total criterion count equals verified plus remaining plus cancelled. A recorded goal may still have `state: "verified"` after a source change. Use its current criteria and `stale` flag to assess completion. The last accessible verification revision remains available after revalidation. The report never estimates completion from commit counts or steps.

## Choosing the next action

- **start** means a queued goal can be considered for `goals start`. Check prerequisites first.
- **collect-evidence** means an active goal needs work or proof. Use the step count to locate the latest checkpoint in local status. Inspect side effects before resuming interrupted work. Verify only after reviewing one distinct proof per criterion.
- **resolve-dependencies** lists unmet prerequisites. Review each first. A withheld dependency requires authorized local review. Its ID is omitted. A cancelled prerequisite requires replanning.
- **resolve-requirements** means a recorded device, credential or approval block requires confirmation. Never supply a credential value.
- **resume** applies to paused, failed or previously blocked goals. Check the failure count and blockers before `goals resume`. **review-retries** means retries are exhausted at this revision.
- **revalidate** requires reviewing the changed checkout before running `srijika goals revalidate orders --revision "$REV"`. Recheck dependencies, start again and gather fresh evidence.
- **none** means the goal is complete or cancelled. Read the state to distinguish these cases.

## Opt-in client access

Run `srijika-mcp --profile queries --query-goals --project .` for a trusted project. The same flag works with the explicitly permitted queries discovery group. The default server omits this query. Call `srijika_goal_progress` with optional `ids`, `limit`, `offset` and `pageRevision`. Read `structuredContent.result` using the same format as the CLI. Scoped sessions require project-wide read access for the host task and expose only that task at its matching revision. Apply [work permissions](WORK_PERMISSIONS.md) and restrict trusted roots before opening a project.

For embedded clients use `goalProgress(root, query, host)` or pass `queryGoals: true` and `goalProgressHost: host` to the server. Only the trusted host supplies enrichment callbacks. Bind these to one project and its current revision.

```js
const host = {
  budget: ({ task }) => ledger.snapshot(task),
  integration: ({ task, revision }) => {
    const reviewed = reviewedRuns.get(task);
    if (reviewed?.report.checkoutRevision !== revision) return;
    return {
      report: reviewed.report,
      matches: reviewed.confirmedCriterionAndProofPairs,
    };
  },
};
```

Each reviewed pair contains `criterion` and `proof` matching local records exactly. The integration result identifies the report revision, Git tree, mode, check count and one-based covered positions. An unlinked passing run, preview, missing checkout revision or failed check never promotes a manual entry. Verify report provenance in the host. The protocol accepts no caller-provided evidence or receipts.

`consumed` reports task receipts for the current revision in milliseconds, tokens and millionths of a US dollar. Missing receipts or counters yield null measurements. A missing or mismatched ledger yields null for the whole row. CLI runs have no live ledger or integration registry. Reservations and estimates are excluded. The journal lacks comparable per-criterion duration samples, so `remainingDurationMs` is null with `insufficient-history`.

## Reproduce the checks

```sh
SRIJIKA_PROGRESS_BENCHMARK=1 pnpm exec vitest run tests/unit/goal-progress.unit.test.ts
```

The six-goal fixture independently expects eight criteria with two verified, five remaining and one cancelled. Changing one source file moves both verified criteria into the remaining seven. A separate fixture records 257 real journal entries for 32 goals and 64 criteria. On Linux with Node 24.19, ten first-page refreshes after setup took 310.90 ms median and 320.90 ms maximum. At a requested limit of 32 the first page contained 29 rows in 8146 bytes. The final three took 1191 bytes. Measurements include journal replay and source hashing. They exclude process startup and fixture creation.

## Host entry point

The optional scheduling, goal, claim, worktree, budget, integration and delivery functions are available as named imports from `@srijika/mcp-server`. For example, import `goalProgress` and call `await goalProgress(root, { ids: ['orders'] }, host)`. Supply a trusted host and narrow permissions when exposing data to other clients. Importing a function does not register it as a remote tool or start external work.
