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
