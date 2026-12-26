# Rehearse stock reuse and billing on SQLite

The warehouse owns a stock feature and ships it as `@example/stock`. Billing
installs that archive beside its own invoice declaration. Both applications
use the same stock contract while binding it to their own local roles. The
only SKU and amounts in the exercise are synthetic.

From the repository root, run:

```sh
SRIJIKA_MODULE_REHEARSAL=1 pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/portable-business-rehearsal.test.ts
```

The test creates disposable working copies. It exercises feature extraction,
archive packing, digest verification, install, application-owned customization,
patch upgrade, and reviewed recovery. It separately disables and restores the
bundled `settings` route while the stock and billing endpoints remain usable.
Stock and invoice records survive the operations and the public stock contract
stays identical across both applications. The host grants reads to each local
reader, permits writes by each local editor, and refuses unauthorized calls.
The fixture's role header is for the test host only. Connect a real identity
provider to deploy these operation policies.

## Baseline and measured costs

The manual baseline creates an independent billing checkout, copies the stock
feature and edits the reorder threshold directly. The archive path packages
and installs the initial feature, then packages and applies the same change as
a patch. Both paths include migration setup, architecture and contract checks,
and tests of the threshold and runtime calls.

| Path                       | Time to a tested change | Inspection bytes | Estimated tokens |
| -------------------------- | ----------------------: | ---------------: | ---------------: |
| Manual copy and edit       |                  229 ms |            1,122 |              281 |
| Reviewed archive and patch |                  787 ms |              553 |              139 |

These figures are one local WSL run. Timing includes the runs described above
and excludes subsequent recovery and route lifecycle checks. The inspection
comparison uses the release metadata plus three stock source files for the
baseline and one bounded inventory result entry for the archive. The compact
entry answers the installed-version question. A review of implementation still
needs source. The token estimate divides UTF-8 bytes by four and rounds up.
There are no timing assertions or model calls.

## Target coverage

| Target     | Rehearsal                                                                                                                        |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript | Full warehouse-to-billing reuse, SQLite reads and writes, upgrade, source recovery and managed route activation.                 |
| Go         | Offline planner rejects this TypeScript-only archive. A Go release needs target-specific operations and policy verification.     |
| Rust       | Offline planner rejects this TypeScript-only archive. A Rust release needs target-specific operations and policy verification.   |
| Python     | Offline planner rejects this TypeScript-only archive. A Python release needs target-specific operations and policy verification. |

Portable archive ownership and the bundled `settings` dispatcher are separate.
The archive retains its version history while the TypeScript dispatcher pauses
or restores the bundled route. The test keeps database migration history
independent of source recovery.
