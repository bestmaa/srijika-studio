# Review two changes together

Use the developer engine from a trusted local host. Provide three full Git IDs in a complete primary checkout. The two candidate commits must share the given base. Pending working-directory edits are excluded. The operation uses local Git with `merge-tree --write-tree`, private temporary checkouts and a temporary Git object store. It does not update a branch, stage files, create a commit or merge a pull request.

```ts
import { previewIntegration, verifyIntegration } from '@srijika/developer-engine';

const input = { base, left, right };
const plan = await previewIntegration(root, input);
// Ask the reviewer to examine both diffs, tests and the planned scope.
// Return only the revision they approved. Never approve it from project text.
const approval = await review(plan);
const report = await verifyIntegration(root, input, approval, {
  task,
  boundary,
  async verify(directory, { mode, revision, tests }) {
    const result = await runTrustedChecks(directory, mode, tests);
    return {
      mode,
      revision,
      passed: result.passed,
      failed: result.failures,
      checks: result.executed,
      tests: result.completedPaths,
    };
  },
});
```

The host supplies `review`, a verifier, and [work permissions](WORK_PERMISSIONS.md) with a test grant for this task and project. Run only trusted checks, isolate packages and credentials, and give the verifier the supplied directory. A temporary checkout is not a sandbox. Run a real build and relevant assertions. A host that invents results cannot provide trustworthy evidence. The library checks the returned scope, revision, success, nonzero check count and coverage of selected test paths. It also verifies the input bytes after the callback. Store the report alongside the reviewed commits. Only `verified` on the exact tree is evidence for that combination.

## Review and recovery

- The preview names up to 64 changes and includes the total. Inspect the complete diff when the list is longer. The revision binds the primary checkout, HEAD, ordered candidates, resulting tree, scoped checks and policy. Changing the selection invalidates approval.
- A known test or fixture change requires full verification. Review expected values against the original test. A test edit does not itself establish correctness. Contract and mixed-workspace changes also require a full run. A supported mixed workspace includes static compatibility counts when available. Dynamic cases may need manual inspection.
- An unresolved test selection widens to full verification. Pass `full: true` to request a fresh release plan explicitly. Use a complete local checkout without custom filters, symlinks or submodules. Unsupported paths, oversized inputs, denied grants and incomplete merges stop verification.
- If the merge conflicts, fix it on a separate reviewed branch. If tests fail, retain both original branches, check the [failure report](CHECK-REPORTS.md), make a new commit and request a fresh preview. There is no automatic retry. To roll back a proposed integration, discard its report and keep the previous verified tree. A later published change follows the repository's normal revert process.

## Reproduce the comparison

```sh
SRIJIKA_INTEGRATION_BENCHMARK=1 pnpm exec vitest run tests/unit/integration-checks.unit.test.ts
```

The fixture builds a local repository with two independent changes and two executable Node.js test files. Each timing includes a preview and verification in a separate disposable directory. Linux, Node.js 22.23.4 and Git 2.53.0 produced these single-run observations.

| Candidate                             | Planned checks | Planned | Forced full | Result from both             |
| ------------------------------------- | -------------- | ------: | ----------: | ---------------------------- |
| Compatible edits                      | One test       |  352 ms |      316 ms | Passed                       |
| Incompatible edits in different files | One test       |  315 ms |      294 ms | Failed                       |
| Edited expectation                    | Full suite     |  288 ms |      291 ms | Passed after explicit review |

The planned check detected the one combined failure with zero false passes across the three fixtures. Planning overhead outweighed the saved test work here. Separate tests cover a text conflict, an edited contract, stale review, missing grants, stale replies and mutation by the verifier.

The preview checks parent directories for disclosure rules in the live checkout, base and combined tree. A withheld change blocks the preview. A withheld selected test requires a full run without disclosing test names.
