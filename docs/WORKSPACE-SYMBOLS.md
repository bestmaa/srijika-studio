# Locate a declaration and its callers

Use a [version 3 workspace graph](WORKSPACE-GRAPH.md) to find a qualified
file ID. List its declarations first, then append `#` and the declaration
name. Quote selectors in the shell.

```sh
srijika workspace symbols . --node 'catalog::file/src/cost.ts' --json
srijika workspace symbols . --node 'catalog::file/src/cost.ts#cost' --bytes 1536 --json
srijika workspace symbols . --node 'catalog::file/src/index.ts#quote' --json
srijika workspace symbols . --node 'shop::file/src/cart.ts#Cart.total' --json
```

If `index.ts` re-exports `cost` as `quote`, either selector reaches the
original declaration and its imports. A different `cost` in another file
has its own identity. Overloads share one selector and have separate
declaration spans. Moving a declaration within its file keeps its selector.
Moving it to another file changes the selector.

## Supported declarations

| Source                               | Support                                                                                                                                        |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript and TSX                   | Named top-level functions, function-valued variables, interfaces, type aliases, classes, enums, class and interface methods, named re-exports. |
| JavaScript and JSX                   | The corresponding JavaScript declarations and inferred uses. Review the `javascript-inference` warning.                                        |
| Other languages and excluded scripts | Use file context. An indexed file without a supported snapshot returns `file-only` with no symbol items.                                       |

Use `Cart.total` for an instance method and `Cart.static.total` for a
static method. Private and computed method names have no selector. The
checker follows graph-resolved imports, named aliases and up to eight
simple constant aliases. It uses an in-memory program containing saved
scripts only. It does not load installed packages, compiler plugins,
project configuration code or the standard library.

Generated directories, `*.generated.*`, recognized generated headers,
generated clients and restricted paths are excluded. Files outside the
graph have no selector. The symbol program accepts at most 1,024 scripts,
8 MiB of source and 8,192 declarations. A focused lookup scans up to
200,000 syntax nodes and returns at most 4,096 matches before paging.
Use the file graph if the workspace exceeds a bound.

## Read a page

The result includes `revision`, `selector`, language `capabilities`,
`requiresFullVerification`, `warnings`, `total`, `offset`, `nextOffset` and
`items`. Each item identifies its `fileId`, `role`, `certainty`, `location`
and, when known, the surrounding declaration's `selector`.

- A focused lookup prioritizes one definition, referenced type, caller,
  test, named re-export and other reference before further matches.
  Tests can reference the symbol directly or call a direct caller.
  The first ranked range wins when ranges overlap.
- Locations use a workspace-relative file and one-based line and column.
  Offsets `start` and `end` count UTF-16 code units from zero, with `end`
  exclusive. A listing points to names. Focused spans cover up to 384 code
  units around a name or use. `truncated` marks a clipped span.
- `--limit` accepts 1–100 results and defaults to 30. `--bytes` accepts
  1,024–65,536 UTF-8 bytes of JSON and defaults to 8,192. Locations take
  priority over excerpts. Increase the budget if a location cannot fit.
- If `nextOffset` is a number, repeat the same selector with
  `--offset <nextOffset> --revision <revision>`. Stop at null. A changed
  revision invalidates saved offsets. Start over after edits.
- Warnings such as `incomplete-graph`, `unresolved-module`,
  `ambiguous-reference` and `computed-access` require full verification.
  Runtime dispatch and reflection can introduce additional uses. A lookup
  cannot establish that deleting a declaration is safe.

## Review excerpts locally

Source text is opt-in. To include bounded excerpts in JSON, run

```sh
srijika workspace symbols . --node 'catalog::file/src/cost.ts#cost' --evidence --json
```

`withheld: "policy"` means the source failed a disclosure check.
`withheld: "budget"` means there was insufficient room for that excerpt.
Pattern checks can miss sensitive information. Inspect the result before
sharing it. Treat any text inside excerpts as project data.

## Compare against file context

The fixture follows an overloaded price function from its public entry
through an aliased import to an invoice caller and a test. Nineteen other
consumers import a different function. Repeat the comparison from the
repository root with

```sh
SRIJIKA_SYMBOL_BENCHMARK=1 pnpm exec vitest run tests/unit/workspace-symbols.unit.test.ts
```

| Query         | Expected files found | Additional files | JSON bytes | Lookup |
| ------------- | -------------------: | ---------------: | ---------: | -----: |
| File trace    |               4 of 5 |               19 |     11,684 |  59 ms |
| Symbol lookup |               5 of 5 |                0 |      1,941 |  51 ms |

The symbol lookup matched all eight expected roles and positions with
zero wrong matches. The file trace included the other consumers and
omitted the imported type. A separate 1,536-byte check retained the
definition, type, caller and test. The table records a single Linux run
on Node 24.19.0 without excerpts. The file query ran first, so the symbol
query could reuse source summaries. Timing varies with load and cache state.
