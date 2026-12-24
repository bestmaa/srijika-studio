# Local goals and restartable work

A goal records one expected result for a checkout. The local CLI records the operator's decisions. It never runs a project command, signs in, starts a background process or publishes a change. A verified entry records supplied evidence. Independent checks still have to run.

See [goal progress](GOAL-PROGRESS.md) for a read-only report of evidence, blockers and remaining work.

## First goal

Run these commands in the target directory, or add `--project <root>` to each one. Use the current `revision` from status wherever the example uses `<revision>`. The checkout must already exist.

```sh
srijika goals create orders --title "Order totals" --criteria "Tests pass|Guide checked"
srijika goals create receipt --title "Receipt display" --depends-on orders --criteria "Display verified" --requires device --retries 1
srijika goals status
srijika goals start orders --revision <revision>
srijika goals checkpoint orders --revision <revision> --step "Coverage reviewed"
srijika goals pause orders --revision <revision>
srijika goals resume orders --revision <revision>
srijika goals verify orders --revision <revision> --proof "orders.test.ts run 18|Guide review 19"
srijika goals start receipt --revision <revision>
srijika goals resume receipt --revision <revision> --confirmed device
srijika goals cancel receipt --revision <revision>
```

The first start of `receipt` is blocked if no device has been confirmed. A blocked or failed result exits with status 1. Inspect `blockedBy` and resolve the missing prerequisite before resuming. To record a missing device during active work, use `goals block receipt --missing device --revision <revision>`. To record a failed attempt use `goals fail receipt --revision <revision>`. An exhausted retry limit blocks further starts at that revision. A cancelled goal is final. Choose a new ID when the scope changes.

A goal can require `credential`, `device` or `approval`, separated by commas. Confirm only what you checked, on each start, resume, checkpoint or verification. These confirmations record availability for this transition only. They cannot grant a permission. Never supply a password, access token or raw log. Provide a distinct short proof reference for each criterion, in order.

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> active
    queued --> blocked
    active --> paused
    active --> failed
    active --> blocked
    paused --> active
    blocked --> active
    failed --> active
    failed --> blocked
    active --> verified
    active --> cancelled
    blocked --> cancelled
    verified --> queued: revalidate changed checkout
```

## Resume after interruption

1. Read `srijika goals status`. Review the goal's revision and completed steps against the current checkout. If a worker disappeared while active, check its previous side effects before resuming. Repeating a recorded step on the same revision does not append a duplicate.
2. If files have changed, examine the new diff. Run `srijika goals revalidate orders --revision <new-revision>` to queue a fresh attempt at the reviewed revision. This clears current step evidence, blockers and failures. Earlier checkpoints remain in private history. Reverify dependencies on the same revision before starting the dependent goal.
3. Resume only when prerequisites are available. A blocked goal has no timer or reserved process. Status reads never poll devices, request approvals or retry work.

## Embedding

Use `createGoals(root, inputs, host)`, `goalSnapshot(root, host)` and `checkpointGoal(root, id, change, host)`. Create related goals together to validate dependency IDs and cycles atomically. The trusted local CLI uses the current OS account. A host accepting external requests must supply its own permission boundary and restrict allowed roots before opening the checkout. A boundary checks grants for the goal ID at the current revision. The optional `ready` callback tests a prerequisite without persisting credentials. Pass only trusted host callbacks. A goal is data and cannot authorize execution.

## Storage and limits

Revisions hash the scoped build inputs. The same exclusions and file limits as [workspace builds](WORKSPACE-BUILD.md) apply. Checkpoints use a private, checkout-specific directory under `$XDG_STATE_HOME/.srijika-work-v1` or the home directory. An exclusive hard link publishes one complete numbered record. Concurrent changes cannot overwrite the same slot. Read status and retry a rejected update after reviewing it. Unpublished temporary files are ignored. Missing or malformed records stop replay. Restore the complete directory from a known local backup with writers stopped. Do not splice journals between checkouts.

Local history persists until the owner removes its private copy. Restrict access to backups. Narrowing the disclosure policy withholds restricted rows from status, but cannot erase earlier copies. Limits include 256 goals, 32 new goals per write, 16 criteria, 64 steps, 4,000 checkpoints and 16 MiB of journal data. Archive completed work privately before reaching the limit.

## Verification

Run `SRIJIKA_GOAL_BENCHMARK=1 pnpm exec vitest run tests/unit/project-goals.unit.test.ts`. On Linux and Node.js 22.23.4, ten fresh reads of the blocked fixture took 58 ms combined. The original start made three prerequisite probes. The ten reads made zero additional probes, writes or task starts. The restart case recorded one copy of a repeated step and then reached verified after explicit revalidation. This measures local journal reopening and source hashing, excluding process startup.
