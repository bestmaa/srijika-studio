# Manage local service modules

Run `srijika module --help` to check that your CLI supports the commands below.
From a source checkout, build with `pnpm cli:build` and substitute
`node packages/cli/dist/cli.mjs` for `srijika` when running from the repository
root. The commands run locally without an account.

Use [publisher review](MODULE-PUBLISHERS.md) to check third-party packages offline.
For a connected checkout, see [registry trust](MODULE-REGISTRY.md),
[device consent](MODULE-CONNECTIONS.md) and [reviewed requests](MODULE-INTENTS.md).
The [two-product rehearsal](../examples/portable-business-rehearsal/README.md) exercises local reuse.

## Choose a source

- **Bundled service module** — Follow the SQLite example below. Use `status` and the lifecycle commands to inspect and manage the installation.
- **Feature from another project** — [Review the source selection](FEATURE-EXPORT.md), then [pack and install a local archive](LOCAL-MODULE-ARCHIVES.md). The reviewed feature and the installation have different plan IDs. A portable receipt records the imported source separately from the bundled module lock.

## Try a bundled module on SQLite

Start with a new, empty directory named `shop`. Select a bundled module from
the list and preview its installation.

```sh
mkdir shop
srijika backend init shop --database sqlite
srijika add --list --json
srijika module status --project shop --json
srijika module install settings --project shop --json
```

The initial status has no installed modules. The preview includes `auth`,
`roles` and `settings`, in prerequisite order. Review the files, permissions,
registration instructions, migration and any blockers. A preview leaves the
project untouched. Save your work in version control before applying changes.

Replace `INSTALL_ID` with the reviewed `planId`. Keep the same project,
module and options. The second command checks the recorded versions,
dependencies, consumers and tracked file status.

```sh
srijika module install settings --project shop --plan-id INSTALL_ID --json
srijika module status --project shop --json
```

Installation writes source. Review database setup separately with
`srijika backend setup shop` before running the service. See
[service modules](MODULES.md) for setup, first-owner registration and custom
hosts. For a service workspace, use the workspace root and add `--app api`
on every module operation against the installation. An install can include
`--ui dashboard` for an existing TypeScript dashboard. Use
[feature recipes](FEATURE-SETS.md) to select multiple bundled modules together.

## Pause and restore routes

Stop the API. Preview each action and review the result before running the
matching command with its own ID.

```sh
srijika module disable settings --project shop --json
srijika module disable settings --project shop --plan-id DISABLE_ID --json
srijika module status --project shop --json
srijika module enable settings --project shop --json
srijika module enable settings --project shop --plan-id ENABLE_ID --json
```

Check `enabled` on the settings entry and restart the API after a transition.
These commands change managed TypeScript routes. The handlers, dashboard pages,
workers and stored records remain in place. See
[activation and recovery](MODULE-ACTIVATION.md) for protected modules,
dependencies and custom host behavior.

## Review removal or take ownership

Choose one action for the module. Inspect its impact first.

```sh
srijika module impact remove settings --project shop --json
srijika module impact eject settings --project shop --json
```

Impact reports list consumers, shared and exclusive files, local edits, resources,
registration and blockers. They never authorize writes. For a supported managed
TypeScript service, preview the chosen change separately. For example, to remove
the module, review the preview and substitute its ID.

```sh
srijika module remove settings --project shop --json
srijika module remove settings --project shop --plan-id REMOVE_ID --json
```

Removal keeps shared helpers, resource declarations, migration history and
stored data. Review external callers and dashboard links before restarting.
Schema cleanup requires its own migration review.

To keep the module running and maintain its source yourself, use `eject` in
both commands on an enabled installation. Ejection transfers responsibility
for the source and pages to the project. Keep license notices and maintain
those files directly. Subsequent managed removal is blocked.

## Use the JSON interface

With `--json`, read one JSON value from stdout and check the exit code. A
successful command exits zero. A blocked plan or invalid input exits nonzero.

- `validate` checks a [portable manifest](PORTABLE-MODULES.md). `plan` resolves
  an offline catalog for a selected target and available bindings. Both are
  read-only. Downloading, trusting and installing third-party packages remain
  outside this workflow.
- `status` reports installed modules and tracked files. A successful inspection
  can include `edited` and `missing` entries. Check these before changing files.
- `install`, `enable`, `disable`, `remove` and `eject` preview by default.
  `--dry-run` makes this explicit. Use only `--plan-id` for approval.
  Check `applied` to distinguish the reviewed write from a preview. If the
  state changes, request a new preview and review it again.
- Read `diagnostics` on a blocked portable plan, `blockers` on a blocked
  installation preview or impact report, and `error` on failures reported
  with `ok: false`. Keep these reports local if the project is private.

## Review upgrades

Install commands and recipes stop when a requested module already has a
different version pinned. Review the upgrade first, then repeat the install.
The archive preview checks the installed receipt against its managed source.
Restore any edited managed files before applying an upgrade.

Use `srijika module upgrade settings --project shop --json` to
review the template supplied by your current release. Supply `--to` with the
expected numeric template version to require that version. In a service workspace,
add `--app api`. For a portable package, choose a project-relative archive
and the expected semantic version.

```sh
srijika module upgrade orders-1.0.1.sjm --project shop --to 1.0.1 --json
srijika module upgrade orders-1.0.1.sjm --project shop --to 1.0.1 --plan-id REVIEWED_ID --json
```

The preview lists exact resulting versions, affected files, dependency
impact and a test plan. For a local archive, use `--sha256` with a trusted
digest and repeat `--bindings` for the project's configured bindings when
needed. Portable updates require a forward stable release in the same
major version (same minor line before 1.0). Exact dependency pins, new
permissions, removed managed files or ownership conflicts can block an
update. Use the Modules view to review **Upgrade Bundled Module** or
**Upgrade from Local Module Archive**.

The core result compares declared package metadata to the current release.
Use `--core <version>` to require that exact version in the project's
`package.json` and in the running release. With no verifiable pin the
preview reports unknown compatibility. Apply package manager changes and
run the target suite separately. Use `--migrations block` to stop plans
with pending database statements. The default `review` policy shows SQL
for separate approval before running a migration.

## Recover a completed or interrupted upgrade

Keep custom providers, access policies and application code in project-owned
files outside the managed output. An update leaves those files available to
the application. When both a managed file and its incoming release changed,
compare the reported base, local and incoming hashes. Save the custom work and
resolve the conflict before running a new preview. Avoid manual lock edits.

Stop the API and save your editor files before recovery. The upgrade result
or failure message includes a recovery ID. List snapshots if you need the ID.

```sh
srijika module recover --project shop --json
srijika module recover RECOVERY_ID --project shop --json
srijika module recover RECOVERY_ID --project shop --plan-id REVIEWED_ID --json
```

You can also run **Recover Module Source** in VS Code. Review every affected
path. Recovery restores the prior source and pins only after checking the
current bytes. Reconcile independent edits separately if they block the
plan. Portable recovery also checks the other installed receipts. If that
catalog changed, review its dependency pins and reconcile the intervening
changes first. Run the target test suite after recovery.

Snapshot files are private project state under `.srijika/module-recovery/`.
Keep the snapshot and any adjacent `.srijika-*.bak` files until you verify the
recovery. If a process stopped before creating a snapshot or during recovery,
check for a running process before inspecting leftover lock and backup files.
Preserve a copy before any manual cleanup.

Recovery checks file migration history and local SQLite receipts. A changed
history or a schema change without verifiable runtime receipts requires a
separate database recovery plan. Use an appropriate data backup or a reviewed
forward migration. Keep applied migration files and checksums intact.
