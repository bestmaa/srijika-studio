# Review and run tests with Guard

On a project with Guard tests enabled, start with a plan. Inspect the top-level
`planId`, `tests.scope`, `tests.files`, `tests.warnings` and `tests.blocked`.
Planning reads the saved sources and test metadata without running application
code or tests. Review the listed test files and their imports before approval.

```sh
srijika guard plan --project ./my-app --changed src/pricing.mjs --strict --json
srijika guard verify --project ./my-app --changed src/pricing.mjs --strict --apply "$PLAN_ID" --json
```

Set `PLAN_ID` to the top-level ID from the reviewed plan. Keep the same project,
changed paths and flags when verifying. Guard checks the revision before starting
tests and again after they finish. Review a fresh plan after any change to the
checkout inputs or test selection.

Guard selects affected tests when the static impact graph connects every changed
path to tests and indexes the discovered suite. It selects the full supported
suite when paths are deleted or unknown, connections are uncertain, or affected
coverage is incomplete. This gives you a broader check for the changed paths.
Completion in strict mode requires full verification without `--changed`, even
when an affected plan expands to the full suite.

```sh
srijika guard plan --project ./my-app --strict --json
srijika guard verify --project ./my-app --strict --apply "$FULL_PLAN_ID" --json
srijika guard finish --project ./my-app --strict --json
```

## Supported projects

Guard runs Node's built-in test runner with explicit project-relative test files.
Use a project with no `test` command in `package.json` or with exactly
`"test": "node --test"`. Generated browser blueprints register their checks with
`node:test`. In React projects, `node:test` works for framework-neutral logic
with Node-compatible imports. Use a discoverable name such as
`tests/pricing.test.mjs` and register each check with `test()` or `it()`. A file
that only runs assertions at module scope needs a named test case to provide
Guard evidence.

Guard looks for JavaScript and TypeScript tests by conventional names such as
`price.test.mjs`, `price.spec.ts`, and `test-price.js`, and by directories such as
`test/`, `tests/`, `__tests__/`, and `e2e/`. Files need to run with the installed
Node runtime. TypeScript files must work with Node's native type stripping. JSX,
custom loaders, workspaces with their own test commands, and runners such as
Vitest, Jest, and Playwright require separate project commands. Guard leaves
custom runner configurations, lifecycle hooks, and commands unexecuted.

Tests can import dependencies already installed in the checkout.
Approved test code runs with your local permissions and can still access files,
environment variables, and services. Guard excludes generated and dependency
directories from discovery and rejects linked, hidden, or withheld test entries.
Keep file-writing tests in a temporary location outside the reviewed checkout.

## Test results

- `passed` means every selected file reported at least one passing case and the
  suite completed without failures, cancellations, skipped cases, or todos.
- `failed` means a case, file, or the runner failed.
- `missing` means there was no executable suite or the run lacked complete
  evidence. Tests with skips or todos, empty files, and unsupported suites leave
  verification incomplete.

Guard records the number of test files with observed passing cases. A failure
or incomplete run cannot provide test evidence for completion. Use the direct
project test command to see test diagnostics or to run a different test suite.
