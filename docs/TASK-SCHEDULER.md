# Scheduling project goals

Use the developer engine SDK from a trusted local host. The host chooses the work and owns execution, permissions and the goal journal. Planning is read-only. Nothing in a project's text selects commands to run.

```ts
import {
  goalSnapshot,
  planProjectTasks,
  scheduleProjectTasks,
  type ProjectTask,
  type ScheduleHost,
} from '@srijika/developer-engine';

async function reviewPrice(root: string, host: ScheduleHost<string>) {
  const state = await goalSnapshot(root, host);
  const tasks: ProjectTask[] = [
    {
      goal: 'review-price',
      operation: 'price-check/v1',
      scopes: [{ path: 'src/price.ts', mode: 'read' }],
      resources: { cpu: 1, memoryBytes: 33554432, diskBytes: 1048576 },
    },
  ];
  const limits = { cpu: 2, memoryBytes: 67108864, diskBytes: 2097152, concurrency: 2 };
  const plan = await planProjectTasks(root, state, tasks, limits);
  if (plan.tasks.some((task) => task.missingOutput)) return plan;
  return scheduleProjectTasks(root, state, tasks, limits, host);
}
```

Create the goal first with explicit acceptance criteria. Schedule queued or retryable failed goals from the same snapshot. See [the runnable claim and verification example](../tests/unit/task-scheduler.unit.test.ts) for a host that reads a file, verifies an export and persists goal evidence.

## Choosing work and limits

- Supply 1–64 tasks with distinct goal IDs from up to 256 visible goals. Each task declares 1–8 claim scopes with a project-relative path, read or write mode and optional symbol or generated output flag. Paths follow the same checks and overlap rules as project claims.
- A goal waits for verified `dependsOn` parents. An omitted parent must already be verified and readable at this revision. Declare up to 32 distinct named `inputs` and 32 `outputs` per task. Each input waits for one verified producer in this batch. Ambiguous producers and cycles reject the plan. A generated write (`output: true`) precedes overlapping readers. Other overlapping writers exclude concurrent access. Declare explicit dependencies whenever order matters.
- Set `operation` to a reviewed identifier covering the implementation version and all relevant inputs. Use short, non-secret identifiers for operations and contracts. Equal operations can share one attempt only with equal revision, state, steps, criteria, prerequisites, requirements, retry history, normalized scopes, contracts and resource requests. Every alias must pass admission. Progress describes the primary task and final rows identify aliases with `duplicateOf` and zero attempts.
- CPU and memory are positive integer slots and bytes respectively. Disk is a nonnegative byte reservation. Supply all three limits for parallel work. Missing limits appear in `unknown` and force one slot. Known limits still apply. Set `concurrency` to 1 for serial execution (default, range 1–32). Before each admission, storage preflight checks the combined disk reservation. The host must enforce actual process limits.
- `timeoutMs` defaults to 300000 and accepts 1–86400000. `retryLimit` defaults to 10 and accepts 0–10. Retries also respect each goal's remaining retry allowance.

## Host responsibilities

1. Supply `ready` for credential, device or approval requirements. Optional `permitted` and `boundary` check goal access, including aliases. Pass the same host to goal operations. Enforce capabilities for the actual work separately at execution time.
2. In `acquire(request)`, check the current goal state and reserve any additional budget. Start or resume each goal with `checkpointGoal` before obtaining active claims with `acquireClaim`. Reserve every declared scope. Use reviewed, isolated worktrees for changes and run with their returned working directory and environment. A source, checkout or disclosure revision change invalidates admission or verification. Clean up partial reservations before returning `{ blocked: 'claim' }` or another blocker. Admission and release hooks must settle promptly.
3. Return a `TaskLease`. Run one operation in `run(signal)` and resolve only after the worker stops. In `verify(value, signal)`, inspect actual results. Return null on failure or provide the exact set of output names and one distinct, nonempty, disclosure-safe evidence string per criterion. Output names alone cannot prove the contents. The attempt timeout covers execution and verification together.
4. Provide `stop()` for interruption or lost contact. Return true only after confirming that the entire attempt has stopped. In `release(outcome)`, checkpoint verified, failed or cancelled outcomes for every goal in the group, release claims and reconcile reservations. Review worktree changes before removal. Only a confirmed stop and successful release allow another attempt after a timeout or lost connection. Explicit worker failures require `retryable: true`. Failed verification is terminal.
5. Subscribe to `progress` and pass an abort signal to cancel active and queued work. An unconfirmed stop (including a second timeout) or failed release produces `lost`. The scheduler retains those scopes and resources for this run. Inspect `retained`, reconcile live processes and persisted claims before any new run, and preserve unreviewed edits.

## Explaining delays

Check the plan's `dependsOn` and `conflicts` first. The scheduler skips waiting tasks to try independent work. In final `results`, a `dependency` blocker names the prerequisite in `blockedOn`. A `capacity` blocker names the resource that cannot fit even when idle. Resolve `missing-output` by adding a producer, `preflight` by checking storage policy and space, and `revision` by refreshing and reviewing the snapshot. Inspect active claims, grants, required resources, budgets or retained workers for other blockers. Replan once the blocker is resolved.

## Reproducing the comparison

Run `SRIJIKA_SCHEDULE_BENCHMARK=1 pnpm exec vitest run --project unit tests/unit/task-scheduler.unit.test.ts`. The fixture submits six different 50 ms waits plus one equivalent request against a temporary project. Each completed operation must pass verification. A local Node 24 run measured the following.

| Requested slots | Starts | Duplicate starts | Peak active | Peak CPU slots / memory MiB / disk MiB | Elapsed ms | Idle slot-ms |
| --------------: | -----: | ---------------: | ----------: | -------------------------------------: | ---------: | -----------: |
|               1 |      6 |                0 |           1 |                             1 / 32 / 1 |      384.1 |         81.3 |
|               4 |      6 |                0 |           2 |                             2 / 64 / 2 |      213.2 |        543.5 |

Both runs coalesced one duplicate. Peak figures track declared reservations. Idle slot time sums unused slot capacity over elapsed time, including planning and admission. Two of the four requested slots stayed idle because the combined resource limits allowed two workers. Wall times vary with storage and load. The test checks work counts and reservation bounds independently of timing.
