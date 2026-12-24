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

## Check loopback requests

A test can listen on a runtime port and still select just the affected
files. This example assumes a listening server created with a named
`createServer` import from `node:http` and a local `const server` binding.

```js
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;
const send = (path, method = 'GET') => fetch(base + path, { method });
await send('/status');
await send('/items', 'POST');
```

The scanner checks each call separately. Here it needs one GET handler for
`/status` and one POST handler for `/items`. Each matching edge points back
to the Fetch expression. A conditional method such as `write ? 'POST' : 'GET'`
on a single path requires a unique handler for each method. Editing the helper
file also selects tests that import it.

The scanner accepts HTTP and HTTPS on `127.0.0.1`, `localhost` or `[::1]`
with an explicit port. It recognizes ports from 1 through 65535 and direct
server address reads from `node:http`, `node:https` or `node:net`. It follows
simple local constants, concatenation and template literals. Helper analysis
covers up to 16 direct calls in the same module and 16 request variants per
Fetch expression. The scanner runs no project code.

Unknown suffixes, external destinations, mutable inputs, helpers passed to
other code, unsupported expressions and overlapping handlers can all force
`fallback`. Check the warning's path, line and column. Use
`srijika context <graph-node-id>` to inspect the connection. A
[reviewed connection](CONTEXT.md#declare-a-dynamic-edge) can document a
relationship while uncertainty still requires the full suite.

### Compare selected and full runs

From the repository root, repeat the synthetic local service check with

```sh
SRIJIKA_REQUEST_BENCHMARK=1 pnpm exec vitest run tests/unit/affected-requests.unit.test.ts
```

One Linux run on Node 24.19.0 produced the following elapsed times. The
first command included planning and any allowed execution. Each separate
`--all` run passed all three test files. The times are observations and can
vary with machine load.

| Change or uncertainty  | Files run | First command | Full suite |
| ---------------------- | --------: | ------------: | ---------: |
| Literal status path    |         1 |        105 ms |     231 ms |
| GET handler            |         1 |        102 ms |     228 ms |
| POST handler           |         1 |        100 ms |     225 ms |
| Edited helper          |         1 |         99 ms |     231 ms |
| Unknown suffix         |         0 |         15 ms |     234 ms |
| Possible external host |         0 |         17 ms |     237 ms |
| Overlapping handlers   |         0 |         15 ms |     227 ms |

All four selected runs passed. Three of seven plans fell back, one for each
uncertain case. Those three timings measure only the blocked plan.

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
