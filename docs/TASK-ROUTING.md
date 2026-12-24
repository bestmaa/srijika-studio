# Optional task routing

Use the host library when a client can offer more than one execution profile. Project files, the CLI and the default server require no provider configuration. These functions neither contact a service nor start a task.

## Client example

```js
import { taskRequirements, recommendTaskRoute } from '@srijika/mcp-server';

const request = taskRequirements({
  type: 'review',
  scope: 'file',
  contextTokens: 2048,
  maxLatencyMs: 10000,
  required: ['structured-output'],
});
const advice = await recommendTaskRoute(request, {
  version: 1,
  current: 'small',
  manual: false,
  localOnly: true,
  approvedAlternatives: ['wide'],
  routes: [
    {
      id: 'small',
      runtime: 'local',
      available: true,
      contextTokens: 512,
      capabilities: ['structured-output'],
      estimate: { durationMs: 500 },
    },
    {
      id: 'wide',
      runtime: 'local',
      available: true,
      contextTokens: 4096,
      capabilities: ['structured-output'],
      estimate: { durationMs: 3000 },
    },
  ],
});
// Offer advice.suggested ('wide') for review. The current choice is unchanged.
```

Version 1 accepts inspect, plan, edit, review, test and build tasks at symbol, file, project or workspace scope. The descriptor copies only these categories, the required context capacity in tokens, optional latency ceiling in milliseconds, required capabilities (text, structured-output, image-input or functions) and optional reasoning level (low, medium or high). It strips extra fields. Keep prompts, file paths, secrets and selectors outside this descriptor.

Use stable, nonsecret aliases for the host's exact profiles. Advertise at most 64 distinct routes. Supply capabilities, supported reasoning levels, availability and estimates from the client. A missing requested control rejects the candidate. A latency estimate is no guarantee. Omit the host or send an unsupported version to receive `unsupported`. The caller can always skip negotiation.

## Consent and limits

The current profile comes first. A manual choice is exclusive, even if offline. In automatic mode only alternatives explicitly approved by the user are tried, in order. Read `rejected` for reasons such as `context`, `reasoning`, `latency` and `unavailable`. If all fail, `blocked` has a null suggestion. Ask for a new decision or continue the offline workflow. Advice grants no authority to switch or spend.

Local-only is the default. Respect any stricter project policy. Remote advice also requires all of the following.

1. The host explicitly sets `localOnly: false` and supplies its trusted `scope`. Bind the alias to one destination and profile for the entire operation.
2. Follow [work permissions](WORK_PERMISSIONS.md). Review the exact payload under the disclosure policy. Create `op = taskRouteOperation(request, alias, scope, paths)` with all proposed source paths. An empty list means no project files. The network grant must cover the destination and paths. Include a read grant for those paths.
3. After human confirmation, obtain `approval = await boundary.approve(op)` and pass `remote: { boundary, paths, approval }`. Advice checks the approval against the request, destination, paths, task and revision. It returns neither paths nor the handle. Changing any binding requires fresh review. The host must enforce payload contents separately.
4. If the user accepts, recheck policy and reserve resources. Use `boundary.execute({ ...op, approval }, work)` for the separately implemented operation. This consumes the approval. Never transfer consent to a fallback.

For metered work pass `scope` and `budget: ledger.snapshot(scope.task)` from the same checkout. Supply estimates in `durationMs`, total `tokens` and `costMicros` (millionths of a US dollar) for each active limit. A cost estimate requires `priceSource` of `quote`, `rate-card` or `free` (zero only). Stale task or revision, unknown usage, unsupported enforcement, missing estimates and exceeded limits block advice. Remaining capacity already reflects reservations. Advice does not reserve resources or alter limits. The host must reserve against current limits and settle actual usage before retrying. Omitting metering provides no spending authorization.

## Reviewed offline comparison

Run `SRIJIKA_ROUTING_BENCHMARK=1 pnpm exec vitest run tests/unit/task-routing.unit.test.ts`. The fixture locates the orders declaration and reviews the note field. Both must identify the expected source line, caller and full-suite verification requirement. The field review must also return every item in one page. The fixed baseline runs the ordinary CLI at 4096 tokens. The example client uses approved local capacities of 512 and 4096 tokens, respectively. The smaller lookup permits pagination.

A Linux run on Node 24.19 used one warm-up and ten alternating pairs per task. Time includes recommendation when enabled and ends at CLI return. Bytes count actual JSON output, excluding the terminal newline.

| Profile | Passed | Output cost (bytes) |   Median |      p95 | Provider charge |
| ------- | -----: | ------------------: | -------: | -------: | --------------- |
| Fixed   |  20/20 |              82,290 | 58.61 ms | 62.43 ms | unavailable     |
| Advised |  20/20 |              55,290 | 59.41 ms | 63.44 ms | unavailable     |

The smaller page reduced output by 27,000 bytes. This checks the cost of producing reviewed task context locally. No external calls were made. Billed tokens, provider cost and model quality remain unmeasured. Traverse further pages when the task requires more evidence.
