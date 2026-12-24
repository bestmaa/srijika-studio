# Optional budgets for managed work

A trusted host can share one `WorkBudget` across concurrent requests for one project and revision. The ledger is in memory. It has no credentials, payment integration or implicit persistence. Ordinary local commands remain independent. A client that cannot enforce an operation's bounds must report `unsupported` (the default). Such a ledger declines all reservations.

## Set limits and inspect the remaining allowance

Use a canonical absolute project root, the current goal snapshot revision and a goal ID. This example assumes the client can enforce the supplied upper bounds.

```ts
import { WorkBudget } from '@srijika/developer-engine';

const scope = { root, revision, task: 'review' };
const budget = new WorkBudget({
  root,
  revision,
  enforcement: 'managed',
  project: { durationMs: 900000, tokens: 50000, costMicros: 2000000 },
  tasks: { review: { tokens: 4000, costMicros: 250000 } },
});
const request = {
  durationMs: 30000,
  tokens: 2000,
  costMicros: 150000,
  priceSource: 'quote',
} as const;
const decision = budget.reserve(scope, request);
if (decision.allowed) {
  // Use cancel(decision.id) instead if the operation is declined before starting.
  budget.start(decision.id);
  // After the authorized operation finishes, supply the actual client receipt.
  budget.settle(decision.id, {
    durationMs: 14200,
    tokens: 1380,
    costMicros: 93000,
    priceSource: 'receipt',
  });
}
const status = budget.snapshot('review');
```

All values are nonnegative integers. Duration counts cumulative operation milliseconds, including each concurrent operation separately. Tokens count the total charged input, cached and output tokens once each. Cost is millionths of one US dollar. Here the review has 2620 tokens and $0.157 left, with 885800 ms available under the shared time limit.

An omitted limit is unrestricted. A zero ceiling is a real limit. `remaining` reports the tighter active project and task allowance after measured usage and outstanding reservations. Check `unknown` before treating zero as exhaustion. A missing counter makes its affected total null and blocks further reservations against that dimension. Unobserved, unlimited dimensions never become a synthetic zero charge.

## Approval and recovery

- Reserve synchronously before starting any costly step. A denied reservation has no ID and changes no counters. For `approval-required`, show the unit, current allowance and proposed step. Decline by leaving the operation paused. After explicit user consent, the trusted host may call `budget.approve(scope, { task: { tokens: 6000 } })` and retry. A project limit requires a separate explicit `project` ceiling. Approvals replace existing ceilings with equal or larger absolute values, so repeating the same approval adds nothing. Keep the same ledger for subsequent requests.
- Estimates use `quote` or `rate-card`. Only an actual `receipt` supplies measured charges. A confirmed free operation uses `costMicros: 0, priceSource: 'free'`. Missing prices stay unknown. Rounding an external quote up to whole millionths protects the bound. Do not use a best guess to authorize work without a hard upper bound.
- Call `start(id)` immediately before execution. It rechecks outstanding commitments in case another receipt exceeded its reservation. On rejection, cancel the unused reservation. Once started, even failed or cancelled work requires `settle(id, receipt)`. Supply `{}` when no receipt arrives. Use `reconcile(id, partialReceipt)` later to fill missing counters. Previously measured numbers cannot change. An overrun is reported in full.
- `snapshot(task)` distinguishes estimates for settled operations, outstanding reservations, measured receipts and their price sources. Its `project` totals include every task. Never add the project figure once per task. A new revision, different checkout or process restart requires the host to reconcile prior spending and authorize only the remaining allowance. Separate processes cannot share this ledger implicitly.
- Each ledger accepts up to 256 configured task limits and 4096 retained operations. Per-operation amounts are bounded by the largest safe integer divided by 4096, rounded down. A full ledger blocks additional requests. Protect the ledger and reservation IDs as host state. Give clients only snapshots they are authorized to read.

## Scheduled work

Wrap a [schedule host](TASK-SCHEDULER.md) with `budgetedScheduleHost(host, budget, meter)` and pass the result to `scheduleProjectTasks`. The meter's `estimate(request)` must cover one attempt through verification. `receipt(request, outcome, id)` returns actual counters. Use `reserved(request, id)` to track outstanding IDs and `denied(request, decision)` to explain a budget blocker. Admission and receipt collection must be local and prompt. Keep all billable work inside the covered attempt. Reserve separately for additional steps.

The wrapper preserves the host's permission checks. A reservation grants no file, credential or network access. Claim denial cancels an unused reservation. A failed attempt consumes its receipt before a retry. Missing or malformed receipts block subsequent limited work until reconciliation. A lost worker whose stop is unconfirmed retains its reservation. Confirm termination before settling it manually. Shared operations charge their primary task once. If another alias has its own task limit, `shared-limit` blocks admission. Run those goals separately with their own approvals.

## Reproduction

Run `SRIJIKA_BUDGET_BENCHMARK=1 pnpm exec vitest run --project unit tests/unit/work-budget.unit.test.ts`. A local Node 24 run with 100 synthetic receipts averaged 66.1 microseconds per reservation and cancellation over 1000 checks, including checkout identity checks. The benchmark verifies unchanged totals after cancellation and uses no external service.

| Source                                         | Duration ms | Tokens | USD millionths |
| ---------------------------------------------- | ----------: | -----: | -------------: |
| Estimated for 100 steps                        |       10000 |   5500 |           3000 |
| 50 receipts at 83 ms, 31 tokens, 24 millionths |        4150 |   1550 |           1200 |
| 50 receipts at 65 ms, 45 tokens, 20 millionths |        3250 |   2250 |           1000 |
| Measured project total                         |        7400 |   3800 |           2200 |
