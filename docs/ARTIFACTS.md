# Inspect local build storage

Run a read-only preview in the exact checkout that produced the outputs.

```sh
srijika artifacts preview --project .
srijika artifacts preview --project . --min-age-days 7 --max-bytes 536870912 --json
```

A preview creates no directories, locks, receipts or project files. It never starts a build or removes anything. With no quota it selects verified outputs last used at least 30 whole days ago. The second command simulates a 512 MiB budget for this checkout, selecting eligible outputs oldest first until the remaining logical size fits or no further eligible output exists. Set `--min-age-days 0` to include fresh outputs in the preview. These options apply to one invocation.

## Ownership

Directory names alone never establish ownership. A cooperating producer calls `withArtifactBuild(root, directory, kind, build)` from the developer engine. It declares its result reproducible, receives a newly created empty directory and must finish all writes before resolving the callback. Existing directories are never adopted. Only a successful build with an allowed, flat file set receives an ownership receipt.

The directory must be `.srijika/artifacts/<kind>/<key>` under the canonical checkout. Keys start with an ASCII letter or digit and contain up to 128 letters, digits, underscores or hyphens. Reserved device names are excluded.

| Kind    | Permitted generated outputs                                                                                                                            |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `web`   | `index.html`, `bundle.js`, `bundle.mjs`, `bundle.css` and corresponding bundles with an 8–64 character lowercase hexadecimal hash before the extension |
| `cargo` | An isolated `program` or `program.exe` and simple generated `.rlib`, `.rmeta` or `.o` files                                                            |
| `test`  | `results.json`, `coverage.json`, `junit.xml`, `report.html`                                                                                            |
| `cache` | Exactly `archive.bin` and `metadata.json`                                                                                                              |

Use these directories only for disposable producer outputs. Keep sources, hand-authored HTML, original assets, databases and personal files elsewhere. The scanner never adopts ordinary `target`, `build` or `dist` folders. It lists unowned top-level directories as protected without traversing them. Run a separate preview in each nested workspace.

Receipts and exclusive per-output leases are private local files and directories under `.srijika-artifacts-v1/<project-hash>` in an existing absolute `XDG_STATE_HOME` or the home directory, outside the checkout. An identity digest binds ownership to the canonical path and project directory. A receipt also records the output path, kind, proof of directory and file identity, contents, logical size, last use and reproducibility. A copied project cannot reuse the original receipts.

Use `withArtifactRead(root, directory, read)` for a cache hit. It holds an exclusive lease during the callback, verifies the files on both sides and advances last use only on success. Every participant must use the same state directory. An active or interrupted lease protects the output. Inspect unfinished producers and confirm they have stopped before recovering an abandoned lease. Failed builds can leave unowned output for manual inspection.

## Read the JSON report

- `owned` gives each verified output's file list, byte counts, content and identity digests, last-use time in Unix milliseconds and age in days. `protected` names exclusions. Paths blocked by the project's disclosure policy are withheld.
- `bytes` and `overBudgetBytes` cover verified, inactive outputs only. Unowned, changed, active or unreadable data is outside the budget. Review total filesystem space separately.
- `selected` lists the exact directories for this preview. Match them with `owned` to inspect their files. `plannedBytes` is the sum of their logical sizes. `remainingBytes` estimates the logical size left. Re-run the preview when the revision changes.
- `allocatedBytes` and `reclaimableBytes` estimate regular-file allocation from reported block counts for all owned outputs and the selected subset respectively. Unsupported allocation measurements are null. Directory overhead, open handles, compression, snapshots, shared extents and other writes can change the actual free-space result.
- `duplicates` pairs independently allocated candidates with matching size and content digest. Equal contents do not establish ownership or prove that removing one copy frees physical space. A duplicate has no effect on selection.
- Unexpected files, extra directories, nested project markers, symbolic links, hard links, identity changes and changed contents protect the whole output. Unsupported mounts and files over 16 GiB are excluded. Scans bound each output to 128 entries, with up to 512 owned outputs and 4,096 owned files per report.

## Reproduce an allocation check

```sh
SRIJIKA_INVENTORY_BENCHMARK=1 pnpm exec vitest run tests/unit/artifact-inventory.unit.test.ts
```

On Linux under WSL with Node 24.19.0, five previews of eight independent 1 MiB files and one hard-linked test result took **106.80 ms median**. Peak resident memory for the test process, including the test runner and fixture, was **209,508 KiB**. Seven equal-content copies were identified. The preview reported **8,388,608 reclaimable bytes**. Removing only the eight disposable fixture files in the test reduced the separately measured allocation by **8,388,608 bytes**. Both names of the shared file retained their original contents. This checks regular-file blocks on the fixture filesystem, without promising an equivalent change in system-wide free space.

## Stage a reviewed selection

Automatic cleanup is off. A preview has no side effects. Review every selected directory, file, size and exclusion before using its revision. Repeat the same flags and project path.

```sh
srijika artifacts preview --project . --min-age-days 14 --json
srijika artifacts apply <revision> --project . --min-age-days 14
srijika artifacts status --project .
```

Apply acquires the project storage lease and exclusive output leases. It rechecks the preview, file identities and contents before moving whole directories into a unique `.srijika/recovery-<id>` on the same filesystem. A stale preview, changed owner, active reader or competing build blocks the operation. An empty selection has nothing to apply.

**Staging retains all the data.** `stagedBytes` is the retained logical size. `removedBytes` remains zero. Resolve the pending transaction before another cleanup or tracked build. Inspect the current entries and use exactly one of the following commands.

- To return unchanged outputs to their original directories, run `srijika artifacts restore <restoreReview> --project .`. Restore refuses occupied destinations.
- For **irreversible deletion**, review the entries again and run `srijika artifacts purge <purgeReview> --project .`. Purge verifies each staged file, removes only verified files and removes empty directories. It never recursively deletes unknown contents.

Each operation records a private `audit-<receipt>.json` with the action, project identity, output proofs, sizes and observed free-space change beside the ownership receipts. `removedBytes` measures deleted file lengths. `freeDelta` is a signed observation from the project filesystem during the operation. Other writers, open files, allocation units and journal overhead can change that number.

## Recover an interrupted cleanup

Keep the original checkout, state directory, journal and staged files together. Stop competing writers. After a process crash, verify it has exited before clearing its abandoned lease directories. Keep live leases intact.

1. Run `srijika artifacts status --project .`. It reconciles the private `cleanup.json` journal with the original and staged paths. Missing or altered evidence requires local inspection. Keep both copies if an original destination was recreated.
2. If staging or restoration stopped partway, use the current `restoreReview`. Verified live entries stay in place and the remaining staged entries return to their original locations. A partly staged selection cannot be purged.
3. Once final purge begins, restoration is unavailable. After interruption, inspect the surviving entries and use a fresh `purgeReview` to finish. A null approval field means that action is unavailable.

Leases coordinate participating local clients. Keep other programs from modifying the checkout during cleanup. A private journal supports interruption recovery, but does not protect against another process deliberately racing local filesystem operations. Keep independent backups of irreplaceable data.

## Set a project budget or reserve free space

An optional `srijika.storage.json` in the project root sets storage policy. All byte counts and days are nonnegative integers. For example, the following policy budgets 2 GiB for tracked outputs, retains at least 1 GiB of free space, estimates a 256 MiB build and keeps one named output.

```json
{
  "version": 1,
  "maxBytes": 2147483648,
  "minAgeDays": 7,
  "minFreeBytes": 1073741824,
  "buildBytes": 268435456,
  "exclude": [".srijika/artifacts/web/release"]
}
```

- Exclusions are exact output directories, up to 64 entries. They remain in usage totals. The preview cannot reduce the configured retention window.
- For a low-space check, run `srijika artifacts preview --project . --json`. With a policy, inspect `freeBytes` and `lowSpace`. A tracked build checks the greater of the supplied estimate and `buildBytes`. A quota or reserve requires a positive estimate. The preflight blocks work if the estimate cannot fit or the quota cannot be verified. It never purges automatically.
- A build estimate is a planning input. Include scratch space and metadata. Recheck if other programs use the same disk. An independent producer can call `storagePreflight(root, estimate)` before launch. The tracked build wrapper accepts its estimate after the build callback.
- Remove the optional policy to disable configured limits and use the default preview window. No background cleanup is scheduled. A pending journal still requires recovery, and available-space checks still apply to supplied estimates.

## Measure recovery and rebuild cost

With a local Rust toolchain and the repository dependencies installed, run the disposable comparison.

```sh
SRIJIKA_STORAGE_BENCHMARK=1 pnpm exec vitest run tests/unit/artifact-cleanup.unit.test.ts
```

The fixture transpiles a web bundle and builds a dependency-free Rust program offline in separate fresh target directories. Each run tracks only the generated web files and a copy of the compiled executable. It checks independent sources, an original asset, a database and a separate target file byte for byte.

On Linux under WSL with Node 24.19.0 and Cargo 1.97.1, staging retained **5,411,097 logical bytes** with zero removed. Available space fell by 12,288 bytes during staging. The explicit purge removed 5,411,097 logical bytes and available space increased by **5,435,392 bytes** between the samples after staging and after purge. File blocks accounted for 5,423,104 bytes. Metadata and other filesystem activity can affect those samples. In that run, rebuilding the web output took **44.36 ms** and rebuilding the Rust output took **285.90 ms**, including publication. These timings are specific to the fixture and machine.
