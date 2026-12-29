# Review the complete product pack

Start with a [local manifest and its archives](PRODUCT-PACKS.md). Work from the project root. Use separate directories for each version. Keep the original pack files and the new ones until you have tested both the upgrade and recovery.

```sh
srijika pack inspect packs/shop-v1/pack.json --bindings builtin --json
srijika pack install packs/shop-v1/pack.json --bindings builtin --sha256 "$PACK_DIGEST" --json
# After reviewing the printed change
srijika pack install packs/shop-v1/pack.json --bindings builtin --sha256 "$PACK_DIGEST" --apply "$PLAN_ID"
```

Get `PACK_DIGEST` from the trusted release and set `PLAN_ID` to the reviewed plan ID. Select the actual project runtime with `--target`. List available bindings with a comma between names. Leave off `--apply` to preview every change. You can also use `--project dir` from outside the checkout. The manifest path stays relative to that project.

## Before applying

Read module order, permissions, notices, setup, file digests, contract changes, migration statements and recovery advice. Resolve any blockers and repeat the preview. The plan is specific to the checkout, release, source revision, project policy and proposed files. It expires when those inputs change. Local edits and external consumers may prevent a change. Copy edits to a separate feature before replacing owned source. Review any dynamic references yourself.

A non-null `migrationDigest` requires separate `--migration-consent "$MIGRATION_DIGEST"` alongside the exact `--apply` value. This acknowledges the schema impact only. The command writes project files. It never opens the database or applies SQL. Review and run your normal database migration separately. Keep a database backup for restoration.

| Operation | Manifest to provide                  | Effect                                                               |
| --------- | ------------------------------------ | -------------------------------------------------------------------- |
| install   | First release                        | Installs all pinned dependencies and records ownership               |
| upgrade   | Newer release under the same name    | Replaces reviewed files together and remembers the previous pin      |
| rollback  | Previous pinned release              | Restores that version through a fresh source review                  |
| disable   | Current release                      | Removes active pack files and retains the pin                        |
| enable    | Disabled release                     | Restores the pinned files after checking for conflicts               |
| remove    | Current release, enabled or disabled | Removes the managed files and pack lock. Unowned files stay in place |

Keep the `srijika.pack-*.json` lock and portable module receipts with the project. Rollback covers source files. Restore any external services and database state through their own recovery procedures. If a process stops during a write, inspect the diff and restore the last consistent snapshot before retrying. Clear a leftover `srijika.portable.lock` directory only after confirming no other writer is active.

## Connected projects

To fetch the signed dependencies of an existing manifest, use `pack download` with the manifest path, trusted `--sha256`, `--origin`, `--registry-id`, `--key` and bindings. For authentication, use the paired `--device` or set `SRIJIKA_REGISTRY_TOKEN` with a matching `SRIJIKA_REGISTRY_ORIGIN` in your private shell. Use a trusted public registry key. Never paste tokens into command arguments or source files.

For an approved paired checkout, sync inventory before requesting an install, upgrade or rollback. Use the same origin, registry identity, key, project and bindings on every invocation.

```sh
srijika pack process --project . --origin "$REGISTRY" --registry-id "$REGISTRY_ID" --key "$PUBLIC_KEY" --bindings builtin --json
```

1. The queued request downloads the checked release to `packs/<digest>/pack.json` and sends a preview ID, file count and migration digest. Only pack data is staged. Review the local plan.
2. Approve the exact change in the workspace, including any separate migration review. Repeat the same command with `--apply "$PLAN_ID"` and any required local migration consent. The device checks the current revision again, claims one request and sends a result receipt.
3. If an earlier claim is unresolved, inspect the local diff and receipt before using `--interrupt "$PLAN_ID"`. This reports an interruption without replaying any writes. Restore consistency, sync and request a new change.

For a fresh product, see [the available application and game services](APPLICATION-GAME-SERVICES.md).
