# Managed work policies

Use a policy when a trusted host can enforce the requested bounds. Ordinary
project commands remain independent. Choosing a mode makes no provider
request and grants no network or release permission.

| Mode     | Depth | Maximum context tokens per step | Operations                              |
| -------- | ----- | ------------------------------- | --------------------------------------- |
| economy  | 1     | 2,048                           | Inspect, verify, reviewed creation      |
| balanced | 2     | 8,192                           | Economy operations plus reviewed repair |
| deep     | 3     | 32,768                          | Balanced operations with deeper context |

The host uses `workPolicy(mode).depth` when assembling context and passes its
bounded token estimate to the reservation. A manual action always stays
manual. The trusted runner must verify the exact plan before setting
`approved: true` for creation or repair. The flag alone cannot validate a diff.

## Run a local step

```ts
import { openWorkPolicy } from '@srijika/developer-engine';

const store = await openWorkPolicy({
  root,
  revision,
  mode: 'balanced',
  enforcement: 'managed',
  project: { tokens: 25000, contextTokens: 32000 },
  tasks: { review: { tokens: 3000, contextTokens: 6000 } },
});
const local = { tokens: 0, costMicros: 0, priceSource: 'free' } as const;
const hold = await store.reserve({
  task: 'review',
  operation: 'inspect',
  contextTokens: 800,
  estimate: local,
});
if (hold.allowed) {
  await store.start(hold.id);
  const started = performance.now();
  try {
    await inspectLocalProject();
  } finally {
    await store.finish(hold.id, {
      ...local,
      durationMs: Math.ceil(performance.now() - started),
    });
  }
}
const snapshot = await store.snapshot('review');
```

Use a canonical absolute checkout root, a stable revision and a short task
ID. Start only after a successful reservation. Treat a refusal or a failed
start as a stop. Cancel an unused reservation with `store.cancel(id)`.
After starting, pass measured usage to `finish` or `cancel`. Missing counters
remain unknown. Fill them in later with `store.reconcile(id, measured)`.
An estimate never becomes a measurement. Reconciliation cannot overwrite
a previously observed value.

## Caps and optional routing

[Budget counters](WORK-BUDGET.md) cover duration in milliseconds, total
provider tokens and millionths of a US dollar. Use a quote or rate card for
an estimated price and a receipt for a measured price. A zero ceiling is
binding. Missing counters block new reservations for their capped dimension.
A host unable to enforce a bound must use unsupported enforcement, the default.

The separate cumulative `contextTokens` limit counts the supplied context
estimate once for every started attempt, including failed attempts. Unused
reservations release it. Local steps with no provider calls can run under a
zero provider allowance. Each snapshot distinguishes reserved, estimated
and measured usage. The remaining allowance reflects the tighter project
and task cap.

For optional [task routing](TASK-ROUTING.md), pass `routing.requirements`
and `routing.host` to `reserve`. The current snapshot and checkout scope
come from the store. Only an eligible current or explicitly allowed fallback
route can be suggested. The selected route's bound replaces the initial
estimate. The host still enforces the selected route, network permission and
one-use approval at execution. Reserve each new attempt separately.

Passing an optional third argument to `finish` requests a local provider
usage record. Supply a short provider label, task category, response and,
if needed, a custom measurement adapter. Only supported input and output
counters count toward the total. Cached input and reasoning are subsets.
The adapter may return reportedUSD for a measured price. Missing or invalid
measurements leave the corresponding counters unknown even when an
estimate exists. A usage report write failure returns `unavailable` while
preserving the budget settlement. Reusing an accounted receipt for a new
attempt fails. Reconcile the attempt with its own accounting information.

## Restart and recovery

The first admitted step stores its caps in a private checkout-specific
journal under `$XDG_STATE_HOME/.srijika-policy-v1` or the home directory.
Task names, revisions and receipt identifiers are hashed. Source, prompts,
response bodies and credentials stay outside the ledger. Explicit provider
records use the separate [usage store](USAGE.md).

Reopen with the same caps or omit them to inherit stored limits across
restarts and revisions. Changing an existing ceiling fails. Inspect
`snapshot(task).outstanding` before retrying interrupted work. Pending
holds remain charged. Only a matching mode and revision can start a hold.
Cancel abandoned holds and account for any work already started.

Concurrent writers retry against the latest checkpoint. A busy or corrupt
journal, changed checkout, or unsafe state directory stops work. Keep the
private directory outside the project. Check local permissions and restore
a complete known-good backup before continuing. The journal is limited
to 4,000 checkpoints and 16 MiB. Keep capacity available for settlement.
These local records trust the host and its filesystem.

Run the checks from the repository root.

```sh
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/work-policy.test.ts
```
