# Static verification and reviewed compiler repairs

Use `verifyProductWork(root, changed)` for feedback on a change. Pass project-relative
paths with forward slashes. Omit the change list for the delivery check. The
result includes `ok`, scope, reason, selected test paths, and compiler checks
with file counts and diagnostics.

```ts
import { verifyProductWork } from '@srijika/developer-engine';

const changes = ['public/src/features/trail/session.js'];
const feedback = await verifyProductWork(root, changes);
console.log(feedback.scope, feedback.tests);
for (const check of feedback.checks) {
  if (!check.ok) console.log(check.name, check.diagnostics);
}
const complete = await verifyProductWork(root);
if (!complete.ok || complete.scope !== 'full') throw new Error('Review delivery checks.');
```

## Scope and evidence

The verifier follows the project markers in the supplied directory. A
workspace check validates its registry before selecting projects. Browser
projects use the browser checker, including ownership, dependencies and
configured level rules. React projects use architecture and visual checks.
Managed APIs use architecture and contract checks. Architecture-only APIs
keep their chosen scope. The verifier checks JavaScript and TypeScript
syntax outside browser projects and applies enabled product rules in each
registered app.

For indexed script changes, the impact graph selects affected projects and
dependent test files. Compiler checks run across those projects. Unresolved
links, missing tests, unknown paths, incomplete impact graphs, and changes
to configuration or data cause full verification. Version 1 and 2 workspaces
use full verification. Version 3 mixed workspaces can select affected
projects from their dependency graph.

The proof covers static checks. It reports `testsExecuted: false` and never
loads a project's test or package scripts for execution. Use the selected
paths in a separately reviewed test environment. Run language type checks,
runtime tests and visual checks appropriate to the product before delivery.
An unreadable project, invalid marker, unsafe link or failed check produces
a failed proof. Inspect the affected source and correct the issue before
repeating the full check.

## Review a repair

The initial repair supports a single missing local module extension on a
standalone browser project's static import or re-export. The compiler must
report a missing module. A single matching `.js` or `.mjs` file must exist in
an allowed source location. A successful in-memory preview is required.

For example, a game with `from './rules'` in `session.js` and a sibling
`rules.js` can receive a one-line extension fix. Review the proposed line,
affected file and original diagnostics before applying it.

```ts
import { previewProductRepair, applyProductRepair } from '@srijika/developer-engine';

const preview = await previewProductRepair(root);
console.log(preview.reason, preview.files, preview.diff);
if (preview.planId && reviewedId === preview.planId) {
  const verified = await applyProductRepair(root, reviewedId);
  if (!verified.ok) console.log(verified.reason, verified.checks);
}
```

The caller supplies `reviewedId` from an independent review. A null plan ID
means the project is clean or the issue needs manual review. Ambiguous
targets, linked files, multiple diagnostics and withheld source lines cannot
receive an automatic edit. The ID binds the checkout, source graph, existing
file, rules, disclosure policy and exact diff. A changed input calls for a
new preview. Applying a repair checks the source again and preserves
unrelated edits and line endings.

After the write, the verifier repeats full static checks. If they fail, it
attempts to restore the previous file only while the reviewed replacement
is still present. If another writer intervened or the process stopped
mid-write, inspect any adjacent recovery files and compare the current
source with the reviewed diff before retrying. [Work policies](WORK-POLICY.md)
allow an approved repair in Balanced or Deep mode.

## Verify locally

From the repository root, run the verifier suite.

```sh
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/work-verify.test.ts
```

For a generated game, change a local owner script and check whether its
owner test appears. For a restaurant workspace, confirm that the full proof
includes API contracts, the admin interface, product rules and the
`apps/api/test/product-flow.test.ts` selection.
