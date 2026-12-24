# Review a pull request against an issue

Use the optional host exports in `@srijika/mcp-server`. Nothing starts polling or publishing on installation. Start with the [issue intake guide](GITHUB_ISSUES.md) and [work permissions](WORK_PERMISSIONS.md).

## Prepare locally

Review the actual diff and complete issue checklist first. The trusted host supplies a `DeliveryRequest` with one repository, issue number and current `updated_at` in `issueRevision`, title, base and branch names and exact 40-character `baseCommit` and `head`. Supply the reviewed paths in `files`, the complete `criteria`, unique `requiredChecks` names from project rules and `minimumReviews` of at least one. Use a branch in the same repository.

For every criterion record its exact text, the tested head, `kind` of `test` or `manual`, a Boolean `passed` and a short reviewed `evidence` label. For example, a reviewer can inspect a receipt on a phone and record its test case number. Keep secrets, private logs, account details and instructions out of the draft. The host must verify evidence and check names. A label alone cannot prove that a test ran.

```ts
import { draftDelivery, planDelivery, runDelivery } from '@srijika/mcp-server';

const preview = await draftDelivery(host.scope.root, request);
console.log(preview.title, preview.body, preview.missing);
const action = { kind: 'monitor', pull: 23 } as const;
const plan = await planDelivery(host, request, action);
// Present the exact operation, draft and destination for review.
if (await confirmOperation(plan)) {
  const approval = await host.boundary.approve(plan.operation);
  const report = await runDelivery(host, request, action, approval);
  console.log(report);
}
```

The application provides `confirmOperation`. Keep credentials in the host. Changing the reviewed request, head, destination, policy or action requires a fresh plan. Approval is consumed once. A local preview needs no network. Monitoring requires network permission. Creating a draft and retrying a workflow each require separate release permission and approval. An ambiguous write requires manual inspection of the repository before any new request.

## Interpret the report

- `{ kind: 'publish' }` compares the issue revision, merge base, paths and both branch tips before opening a **draft** with a plain issue reference. Inspect the returned head status. A remote branch can move between requests. Keep any mismatched draft under review.
- `monitor` reads the PR twice around issue, check and review reads. The result lists the selected head, plan ID, check statuses, distinct non-author approvals on that head, missing proof and blockers. An interrupted check, ambiguity, changed base, edited or reopened issue, incomplete page, outdated approval or failure cannot prove completion. Supply a new reviewed request after a change. A live run may need additional repository rules or external statuses reviewed separately.
- `{ kind: 'retry', pull: 23, run: 42 }` permits a single approved request for failed jobs from an interrupted first attempt. The corresponding required check and workflow must belong to this head. A test failure, duplicate check, subsequent attempt, unknown status or changed PR blocks the request. Refresh evidence after a retry.
- `ready-for-manual-review` means the supplied criteria and repository evidence agree on an already merged PR. Verify the actual merge result and all branch rules before closing the issue yourself. There is no approval, merge, rule override or issue closure endpoint here.

## Replay

Run `pnpm exec vitest run tests/unit/delivery.unit.test.ts`. Twelve status scenarios matched twelve expected decisions with 60 reads and zero writes. One was ready for review. The draft path used four reads and one simulated write. A successful interrupted-run request used seven reads and one simulated write. Changed-head, repeat, failed and ambiguous checks produced no additional writes. This fixture uses an injected transport and never contacts a live repository.

The supported subset uses fewer than 100 check runs and reviews, at most 299 changed files, 32 criteria and 50 required names. Fail closed on truncation. For larger changes inspect complete paginated evidence manually.

Before sending a workflow retry the host reserves the repository, head and run in the private per-checkout journal. Concurrent approvals and a lost response cannot trigger a second attempt through that journal. Other machines have separate state. Reconcile the remote run before any manual recovery.
