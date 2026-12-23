# Find tests for a saved change

Run this from the selected project root and use exact paths with forward
slashes. Service workspaces use paths from the workspace root. A graph ID
from `srijika context --graph` can also select a field or operation.

```sh
srijika affected-tests src/shared/menu.mjs
srijika affected-tests apps/api/src/prices.ts orders/field/total --project ./shop --json
srijika affected-tests src/view.test.mjs --runner node
```

The first two commands only plan. Planning uses the complete current graph,
including declared test connections. For each of up to 64 distinct changes,
the planner follows callers back through imports, contracts and their
consumers. It visits cycles once per change and includes edited tests
themselves. Each file appears once with its relevant selectors and one
reason per selector. The `via` ID identifies the dependency immediately
under that test. Use `file:src/view.mjs` to disambiguate a path from an ID.

## Read the result

- `selected` means every change reached at least one test. Check `revision`,
  `tests` and their `reasons` before execution.
- `fallback` returns a nonzero exit status and runs nothing. Review
  `warnings`. Unknown or deleted paths, changes without tests, ambiguous
  requests and unresolved connections can hide dependencies. Even an
  unresolved import elsewhere can refer to a changed file.
- `all` explicitly selects every indexed test file. Run `srijika affected-tests
--all --json` to review that list, then `srijika affected-tests --all
--runner node` if every file uses the built-in Node test runner.

A planning result has `execution: null`. A successful plan does not establish
that tests passed. A broken project marker, unreadable declaration or invalid
connection can also prevent building the graph. Repair it and run the
project's full suite if coverage is uncertain.

The planner follows the compiler's extension rules for script imports.
An import of `./menu.mjs` can resolve to `menu.mts`. If an extensionless
`./price` could resolve to both `price.ts` and `price.js`, or a configured
`@shop/*` alias points to a missing script, the plan falls back even if
other tests match. Review those imports and run the full suite. A catch-all
`*` mapping still permits external packages without local source files.

In 0.16.0 the planner recognizes literal, fixed-prefix GET asset wildcards
such as `app.get('/owner-assets/*', serveStatic({ root: owner }))` when
`serveStatic` is imported directly from `@hono/node-server/serve-static`.
An aliased import works too. A matching literal Fetch path reaches the
static route and its registration file. The supported pattern uses a single
static middleware with an inline `root` option. Custom wildcard handlers,
other middleware, dynamic prefixes, overlapping route matches and unknown
request methods still require review.

For example, a test that constructs a loopback URL at runtime may reach an
API route whose dependency cannot be proved from its saved source. In a
fallback plan, the warning identifies the exact project-relative path,
line, column, connection label and graph node ID. Review the URL and its
method and match them against the current route registrations. Inspect the
node using `srijika context <graph-node-id>` and, where practical, use a
literal local path so the graph can infer the edge. A
[reviewed connection](CONTEXT.md#declare-a-dynamic-edge) can document the
relationship for graph inspection, while uncertainty still forces fallback
for test selection. Run the project suite until the dependencies can be
accounted for.

## Execute a reviewed selection

Supply `--runner node` only in a trusted project. Every invocation rebuilds
the plan for the current files. The runner checks all selected paths before
execution, rejects links and runs each file in a separate process. It accepts
JavaScript and TypeScript files ending in `.test` or `.spec` before the
extension, including `.mjs` and `.mts`. The installed Node runtime must
support their syntax and per-file test summaries. Use Node 24 for built-in
type stripping and these summaries.

Check `execution.success`, `passed`, `failed` and `unverified`. Failures,
empty files, files with only skipped tests and missing summaries all prevent
a successful exit. To inspect a failure directly, run the listed file with
`node --test src/view.test.mjs` in the project root.

For mixed-language suites, alternate runners and browser tests, review the
JSON paths and use the project's own runner. The graph cannot infer every
runtime dependency or discover every custom test. Keep complete verification
in CI and before release, including suites outside the index.
