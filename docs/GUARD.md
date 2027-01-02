# Srijika Guard

Guard helps a team check saved changes and require up-to-date results before accepting a build. It reads the same project markers, [architecture rules](PRODUCT-POLICY-CHECKS.md), dependency graph and [edit claims](EDIT-CLAIMS.md) as the rest of Studio. It runs locally. It needs no account, model provider or background service.

## Install or upgrade

Use Node.js 22.23.4 or newer. From a trusted project, try `npx --yes @srijika/cli@0.32.0 guard policy --json`. An unconfigured project reports `mode: "off"` and keeps its existing scripts. The [release notes](https://github.com/bestmaa/srijika-studio/releases/tag/v0.32.0) describe the changes.

The examples below assume `srijika` is on your PATH. For a local installation, run `npm install --save-dev --save-exact @srijika/cli@0.32.0` and use `npx srijika` in place of `srijika`. Confirm `npx srijika --version` before checking a build. Use the same version in your build environment.

To try Guard on an existing project, start with `srijika guard init --mode observe`, then run `srijika guard check --json`. Review the diagnostics before changing the mode in `srijika.guard.json`. Run a new plan and verification after changing the policy.

## Try it on a new project

Preview the files and review the returned `planId`. Set `CREATE_ID` to the approved value before creating the game.

```sh
srijika create harbor --blueprint game --json
srijika create harbor --blueprint game --apply "$CREATE_ID" --json
cd harbor
srijika guard init --mode strict
srijika guard policy --json
srijika guard check --json
srijika guard plan --json
```

Look at `diagnostics`, `conflicts`, `tests.files`, `tests.warnings` and `tests.blocked`. Review the test files and everything they execute. A preview runs no test code. Use the **top-level** `planId` as `PLAN_ID` for this exact checkout.

```sh
srijika guard verify --apply "$PLAN_ID" --json
srijika guard finish --json
```

A complete strict run returns `allowed: true` and `verified: true`. Save another edit and repeat `finish`. It now exits unsuccessfully. Plan and verify again to establish current evidence. An interrupted test run cannot keep a previous passing test record valid. Keep outputs outside the source tree while checking it.

## Choose the policy

Guard reads `srijika.guard.json` at the selected project root. Pass `--project dir` from another directory. Initialization creates a file only if one does not exist. Edit and review the file in version control to change modes.

| Mode       | Behavior                                                                                                   |
| ---------- | ---------------------------------------------------------------------------------------------------------- |
| `off`      | The default without a file. Guard skips the check and reports no verification.                             |
| `observe`  | Reports findings and missing evidence without blocking. Invalid input and unsafe paths still raise errors. |
| `balanced` | Requires architecture checks and current full verification. Enabled packs can add required tests.          |
| `strict`   | Requires full architecture checks, a successful supported suite and no unresolved competing write claim.   |

Pass `--strict` on **every** plan, verify and finish command in a required workflow to enforce strict mode independently of the project's preferred mode. Use `verified` when consuming completion results. An allowed observation or a successful static check alone cannot establish strict completion.

## See problems while editing

```sh
srijika guard watch --owner mira --json
srijika guard check --changed public/src/features/trail/session.js --owner mira --json
```

Watch emits a first report and checks settled changes until interrupted. It suppresses identical consecutive reports and never launches test scripts. A watcher needs local filesystem event support. Editors and other integrations can call `check` on save instead. Pass up to 64 comma-separated paths. For an exact path containing a comma, omit the flag to check everything. A change outside the reliable impact graph widens verification. A check returns up to eight diagnostics with capped messages, an omitted count and the number of relevant tests. Review local diagnostics for withheld details.

Use a local claim owner only for your own work. A handle coordinates edits and grants no access rights. Release overlapping claims before final delivery. After an affected [test run](GUARD-TESTS.md), repeat the full plan and verification without `--changed` before finishing. An affected run replaces the latest record.

Use [Guard memory](GUARD-MEMORY.md) for short local project decisions. The checkout fingerprint covers untracked inputs as well as tracked sources. The local record is a convenience for a trusted checkout. Anyone able to edit the checker or its private state can bypass a local check. Keep protected builds independent.

## Use a module policy

Install the exact [product pack](PACK-LIFECYCLE.md) and retain its manifest, archives, receipts and lock. Download the policy for that release into a project-relative JSON file. Compare the file with the checksum supplied separately by a trusted publisher.

```sh
srijika guard inspect policies/inventory.json --sha256 "$EXPECTED_SHA256" --json
```

Inspection checks a single file up to 128 KiB. It returns the SHA-256 of its original bytes and the requested module pins. Review all the pins and checks. To approve the file, add its path and the actual lowercase 64-character checksum to the project configuration. Replace the placeholder below.

```json
{
  "version": 1,
  "mode": "balanced",
  "packs": [{ "path": "policies/inventory.json", "sha256": "<reviewed checksum>" }]
}
```

Run `srijika guard policy --json`. Check `activePacks` and `tests`. An active approved pack can require architecture or tests across the project. A disabled pack contributes no requirements. Remove its approval when uninstalling it. A missing lock or changed pin blocks checking until the mismatch is resolved. Upgrade the pack and approval together. Restoring an earlier release also requires restoring the corresponding approval and verifying again.

### Portable version 1 format

A publisher supplies `schemaVersion: 1`, a `pack` object with its name and exact version, and a `modules` array of 1 to 128 exact pins. Each pin contains `name`, `version`, `digest` (archive SHA-256) and a nonempty `checks` array of `architecture` and/or `tests`. All direct and transitive pins must match. Guard rejects unknown keys, duplicate names, duplicate checks and executable options. The project can approve up to 16 files. A policy cannot grant permissions or weaken a stricter project. A policy downloaded earlier cannot check current online membership. Recheck access at the source before sharing it.

## Protect a build

For an existing npm project with a build script, start in strict mode and run the following before verifying. The last command changes the manifest after approval. Use `--manager pnpm` for a pnpm package.

```sh
srijika guard wire --manager npm --json
srijika guard wire --manager npm --apply "$WIRE_ID" --json
```

Use the preview's `planId` for `WIRE_ID`. The original build becomes `build:original`. The new build runs `srijika guard finish --strict` before delegating to it. Existing prebuild hooks or conflicting script names require manual wiring. Review the diff. Run a fresh full strict plan and verification, then run the package build. To undo wiring, restore the original script and remove the extra entry. Unconfigured projects retain their existing commands.

### Required integration check

Use a clean checkout with the approved CLI and locked dependencies, isolated from secrets. Inspect the proposed inputs or apply a trusted review policy before running project tests. Execute `guard plan --strict`, then `guard verify --strict --apply "$PLAN_ID"`, then `guard finish --strict` in the same checkout. Fail the job on any nonzero exit. Follow with the actual compiler, type checks, project test suite and build. Require this job for merges and publication. Avoid copying a previous job's local evidence.

Direct framework commands, other scripts and external editors remain under their own host's control. For custom test runners or native suites that Guard cannot verify, keep the independent required integration job and use balanced static checks where appropriate. Strict verification reports unsupported suites as blocked. See [supported tests and limits](GUARD-TESTS.md).
