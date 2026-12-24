# Read task dashboard data locally

The task dashboard joins the local goal journal with current edit claims,
optional artifact inventory and trusted task receipts. Open the local
[workspace view](WORKSPACE-VIEW.md) with `srijika workspace view [root]` and
select **Activity**. You can append `?tab=activity` to the printed session URL.
This works in a project with local goals even without a workspace registry.
The CLI reads local inventory only when the tab is requested. The equivalent
standalone query includes `--storage`.

![Blocked device work and manual verification in a sample project](images/workspace-activity.png)

In this sample, the three verified criteria were checked manually. No
automated checks were counted. The blocked task still needs a device.
Use Tab to focus a task and Enter or Space to expand it. Review individual
criteria and missing checks before treating a task as complete. Refresh
restarts at the first page. If a page changes during navigation, refresh
to read one consistent snapshot. Task IDs remain stable in a checkout.
The numbered labels indicate positions within the selected list.

```sh
srijika goals dashboard --project . --storage --json
srijika goals dashboard fulfillment --project . --storage --limit 1 --json
srijika goals progress fulfillment --project . --json
```

The totals in goals dashboard and goals progress use the same selected
goal rows and evidence rules. A recorded completion displays as stale when
its checkout changed, or as unverified when accessible evidence cannot
establish completion. Omit IDs to show all accessible goals.
The dashboard uses opaque task IDs, state labels, criterion positions,
owner kinds and counts. To read local goal titles and proof references,
use goals status with the appropriate project permissions. The dashboard
response does not include claim names, project paths, raw check logs,
source contents, credentials or external repository names.

## Data sources and limits

| Field                                  | Source and interpretation                                                                                                                                                                                                                                                                                                    |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| State, next action and criteria        | The [goal progress report](GOAL-PROGRESS.md), including full selection totals even when the page is shorter.                                                                                                                                                                                                                 |
| Ownership                              | Current local edit claims at the same source revision. The row shows count and owner scope kind. Unavailable or withheld ownership stays unknown.                                                                                                                                                                            |
| Builds, tests, devices and integration | Trusted local check receipts matched to the checkout, task and revision. Missing evidence is unavailable. A prior revision is stale. Blocked and skipped checks remain distinct. A passing receipt needs a positive check count and zero failed checks. An invalid or ambiguous latest receipt makes that check unavailable. |
| Error history                          | The number of bounded failure receipts per check kind. The latest current failure can supply a failed-check count.                                                                                                                                                                                                           |
| Measured and estimated usage           | Task-specific receipt and estimate values from the current budget ledger. Duration is in milliseconds, cost is in millionths of a US dollar, and missing counters are null. Reserved budgets do not count as usage.                                                                                                          |
| Elapsed time and task storage          | Measured ledger duration when available, otherwise the latest current receipt's duration. The latest current receipt can supply storage bytes without summing overlapping outputs.                                                                                                                                           |
| Project storage                        | With --storage, the verified local artifact inventory contributes artifact count and logical bytes. It excludes protected and untracked files. Scoped hosts must supply an explicit matching project scope and authorize project-wide storage reads separately.                                                              |
| Issue reference                        | Off by default. A trusted host can supply an already reviewed issue number and state matching a locally linked goal. No remote request is made.                                                                                                                                                                              |

Embedded consumers can import goalDashboard and its types from
@srijika/mcp-server. Supply a GoalDashboardHost with scoped read access and
synchronous lookups from trusted local receipts or ledgers. Bind its
evidenceRevision to the current receipt or issue snapshot when paging.
A single-page call can omit this fingerprint.
A dashboard call does not generate receipts or rerun checks. Route budget
lookups by checkout root, task and revision. Two checkouts may share the
same source revision. Never combine their usage on that basis.

Compare performance only across independent successful observations in one
explicit cohort. A cohort fingerprint represents the workload, device class,
runtime configuration and measurement method. Runtime class and physical
versus emulated observations also need to agree. If there are fewer than
two comparable observations, multiple groups, or conflicting values for
one observation, the aggregate is unavailable. Median, p95 and maximum
use milliseconds from the visible page of tasks. Consumers can select a known cohort explicitly.

## Pagination, retention and removal

Send the returned nextOffset and pageRevision with the same selection
until nextOffset is null. The dashboard uses a maximum of 16 rows in one
bounded response. A changed checkout, reviewed scope or visible claim
set requires a fresh first page. Hidden or unselected claims do not change
the page token. The browser view supports standard Tab navigation and
Enter or Space on Refresh and the previous and next page controls.

The dashboard is a read model. It does not store separate copies of goals,
claims, checks or usage. Existing source stores own retention. For example,
expiring a claim makes ownership unavailable or unclaimed on refresh, and
removed receipts no longer appear. Use the regular artifact workflow to
review storage cleanup. To keep the graph without Activity, stop the server
and run `srijika workspace view . --no-activity`. This hides the tab and
disables its endpoint. Embedded hosts can omit the dashboard integration. The CLI report only runs when
invoked. Keep underlying project data if other local tools still need it.

## Verify with synthetic local history

```sh
pnpm cli:build
pnpm exec playwright install chromium
SRIJIKA_EXPLORER_BENCHMARK=1 pnpm exec vitest run tests/unit/explorer-browser.unit.test.ts
SRIJIKA_DASHBOARD_BENCHMARK=1 pnpm exec vitest run --project unit tests/unit/goal-dashboard.unit.test.ts
```

The fixture checks blocked work, stale checks, a skipped device test,
a failed integration, and missing usage. Every goal and criterion total
is reconciled against the CLI report. Additional checks cover alternate
checkout receipts, protected text, scoped storage, stale pages, one
comparable cohort and absent network access.

On Node.js 22.23.4 under WSL2 on a Ryzen 7 8700G, the long-history fixture
recorded 257 journal entries for 32 goals. Five dashboard refreshes at 16 rows
took 631 ms median and 636 ms maximum. The report occupied 6,353 serialized
bytes. The sampled JavaScript heap peaked at 98.4 MiB from 91.2 MiB before
the refreshes. The timing includes journal replay, claim lookup, source
revision checks and response assembly. It excludes fixture setup. Heap
samples cover the test process and are sensitive to garbage collection.
