# Refresh a mixed workspace

Use `workspace sync` at an unmarked parent directory or the root of a version 3
registry. Version 1 frontend registries and version 2 services keep their own
contracts. Sync never upgrades or overwrites either one.

```sh
srijika workspace sync . --json
```

The default preview is read-only. Review `added`, `moved`, `removed` and
`conflicts`. Once the conflicts are clear, copy the returned `revision` into
the same command. For example, with that value saved in `REVISION`, run

```sh
srijika workspace sync . --apply "$REVISION" --json
srijika workspace sync . --json
```

Only `srijika.workspace.json` can change. The second preview should show
`changedFiles: []`. Sync checks the selected directory, saved registry,
workspace metadata, discovered markers and move choice again on apply.
If the revision is stale, review a fresh preview. Initial creation uses a
hard link to avoid overwriting a newly created registry.

## Discovery order

1. A Srijika marker identifies a React app, browser project, independent API
   or nested version 2 service. Scanning stops at that root. The service and
   its internal apps stay together. Other nested registry versions block sync.
2. Existing roots keep their IDs, mounts, database references and editor
   settings. A registered shared package can stay outside member patterns
   if it has `package.json`, `Cargo.toml`, `go.mod` or `pyproject.toml`.
3. For new JavaScript packages, `pnpm-workspace.yaml`'s `packages` list
   takes priority over `package.json`'s `workspaces` list or
   `workspaces.packages` (npm, Yarn and Bun). Cargo `workspace.members`
   and `workspace.exclude` are evaluated separately. Packages need the
   matching package manifest. Ordinary unlisted folders are skipped.
4. New IDs come from the relative root. If two roots normalize to the same
   ID, assign distinct IDs in the registry and preview again.

Use literal relative paths, `*` for one segment or a final `**` for a subtree.
An exclusion such as `!packages/archive` removes a package match. Existing
registered packages and marked projects keep precedence. The scan skips
[generated and dependency directories](WORKSPACE-DISCOVERY.md). It accepts
up to 128 patterns per ecosystem, 12 levels, 8,192 directories, 65,536 entries
and 128 roots. Symlinks, traversal, unsupported patterns, malformed metadata
and missing literal members block writes. Use plain YAML without aliases or
merges. The YAML limit is 64 KiB. Other metadata files have a 256 KiB limit,
with a 16 MiB total scan budget.

## Recover after a rename

Suppose the API registered as `catalog` moved from `apps/orders` to
`apps/sales`. Update any literal workspace members first. A missing root
and a new root of the same kind could be a rename, so sync pauses. Confirm
the association with the old ID and the new relative path.

```sh
srijika workspace sync . --move catalog=apps/sales --json
srijika workspace sync . --move catalog=apps/sales --apply "$REVISION"
```

Use the revision from the move preview. This updates just the registered
path and retains the app's settings. If several changes are ambiguous, edit
the relevant registry entries together, then preview again. A missing root
with no matching addition is proposed for removal. An existing directory
that lost its marker blocks sync until you restore the marker or correct
the entry. No command above moves or deletes project source.

## Repeat the comparison

From the repository root, run

```sh
SRIJIKA_SYNC_BENCHMARK=1 pnpm exec vitest run tests/unit/workspace-sync.unit.test.ts
```

The test compares file contents before and after each operation. It reports
median engine times for five previews of a workspace with one frontend and
one package, then five previews after adding a standalone API. A no-op
apply changes no files. Applying the addition changes only the registry.

One Linux run with Node 24.19.0 produced the following measurements in
milliseconds. Times vary with filesystem and machine load.

| Fixture | No changes | One API added |
| ------- | ---------: | ------------: |
| npm     |      29.66 |         32.75 |
| pnpm    |      26.38 |         34.65 |
| Yarn    |      26.66 |         31.47 |
| Bun     |      25.06 |         30.67 |
| Cargo   |      24.38 |         29.83 |
