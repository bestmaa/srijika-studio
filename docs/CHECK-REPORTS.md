# Trace a failed check

Use `--report` for one JSON result of at most 8 KiB. It uses the same
checks and exit status as a normal one-time run. Run the commands from
the selected project root. Use `--edited` with one project-relative path
and an optional one-based line number.

```sh
srijika check --code --report --edited src/features/home/Home.ui.tsx:12
srijika check --visual --report
srijika check --all --report
srijika backend check --report --edited src/features/orders/orders.resource.ts
```

## Read the original result

Start with `status`, `profile` and `counts`. A failed or incomplete check
returns a nonzero exit code. Unselected layers contribute zero to the counts.
For the combined profile, `checked` adds both file counts, so a file checked
in both layers counts twice.

- `observations` contains up to eight failures. Each includes its rule code,
  layer, project path, one-based line and column and a folder-based owner.
  Compiler offsets use zero-based start and exclusive end. A test observation
  uses a frame from the selected test file, falling back to its definition.
- `possibleCauses` points to zero-based observation indices. Exact edit lines
  rank first, then edits to the same file, related edits and files changed
  since verification. Code errors precede visual errors at equal relevance.
  These matches suggest places to inspect. They do not establish causation.
- React reports show up to two graph-linked tests per finding when available.
  `coverage: "unknown"` means selection could be incomplete. Run the full suite
  when uncertain. Only a test report with `execution` describes a test run.
- `withheld` counts restricted or overlong findings. `omitted` counts findings
  outside the reporting limits. [Disclosure policy](DISCLOSURE.md) applies
  to paths and rule codes. Test names, assertion text, source and raw stacks
  stay out of the report. A hidden finding still fails its check.

Run the applicable follow-ups independently for full details.

| Command                               | Scope                                              |
| ------------------------------------- | -------------------------------------------------- |
| `srijika check --code`                | React architecture, ownership and blocked adoption |
| `srijika check --visual`              | TSX v1 visual compatibility                        |
| `srijika check --all`                 | Both layers, the default React check               |
| `srijika backend check --json`        | Full backend compilation result                    |
| `srijika affected-tests --all --json` | Review all indexed tests without executing them    |

Run the application's typecheck separately. Reports are unavailable for
watch mode, static browser projects, architecture-only backend scans and
`--summary`. The existing backend summary stays available with
`srijika backend check --json --summary`.

## Investigate one failing test run

Review the [test selection](AFFECTED-TESTS.md) before running trusted code.
Test executions may have side effects.

```sh
srijika affected-tests src/price.mjs --json
srijika affected-tests src/price.mjs --runner node --report
srijika affected-tests src/price.mjs --runner node --report --investigate
```

Only the last command requests an additional execution. On a counted failure
it rechecks the graph revision and runs the same selection once more if the
revision still matches. A changed graph or failed rerun setup yields
`investigation: "unavailable"`. Compare `execution` and `investigation`.
A passing second run suggests intermittent behavior. The original failure,
locations and nonzero exit status remain authoritative. An incomplete
selection executes nothing. The report collects at most 256 failure events
before ranking. Test files without a confirmed pass count as unverified.

## Compare against a verified run

```sh
srijika check --code --report --history save
srijika check --code --report --history clear
```

History defaults to `off`. Use `save` on each run you want to compare.
`history.lastVerified` is null until a prior passing run in that project,
checkout, scope and disclosure policy exists. Test scope includes the exact
selection and selected files. `edits` compares visible indexed script hashes
or backend compiler inputs against that run. Added plus removed files can
represent a rename. Missing indexing or over 4,096 input files produces a
null edit comparison. Results describe saved files at inspection time.

`priorMatches` counts previous matches among up to eight failure signatures
since the last pass. A signature covers counts and visible diagnostic
locations and codes. Distinct errors at one location can match. A separate
investigation never establishes a verified baseline.

The private graph cache stores only digests and counts for up to eight scopes
per project under `.srijika-graph-cache/report-*.json` in an absolute
`XDG_CACHE_HOME` or the home directory. Entries persist until eviction or
`clear`, which removes all report history for the selected project.
Concurrent runs may replace each other's updates. A damaged or unavailable
cache cannot turn a failing result into a pass.

## Reproduce the comparison

Run `SRIJIKA_CHECK_BENCHMARK=1 pnpm exec vitest run --project unit tests/unit/check-report.unit.test.ts`.
The fixture starts with 24 valid contracts. Four trials each add the same
20 unrelated errors and one invalid field type on line 4 of a different
contract. The report receives that edited path without a line number.
The comparison scores whether the first finding identifies both the chosen
file and line. Both commands run the full compiler. Run order alternates.

| Four local runs                         | Correct first location | Returned bytes | Elapsed time |
| --------------------------------------- | ---------------------: | -------------: | -----------: |
| Full backend JSON in compiler order     |                    0/4 |         18,400 |       217 ms |
| Report with edit path and saved history |                    4/4 |          8,316 |       237 ms |

The byte counts include normal CLI formatting. Timings exclude fixture setup
and the initial passing run. These seeded cases measure the value of a
known edit path. They do not estimate accuracy on unknown changes.
