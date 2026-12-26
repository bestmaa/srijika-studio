# Enable or disable TypeScript module routes

Use `srijika module disable` to pause a module on the managed TypeScript router.
The module stays installed. For example, after disabling `settings` and restarting
the API, a request to `GET /api/_modules/settings/public` returns HTTP 404.
Enabling the module restores its routes and the settings that were already stored.

## Preview and apply

Start from a project with [service modules](MODULES.md) installed. Stop the API
and save local changes in version control. For a workspace, select the API with
`--app api` on every command. For a standalone API, omit that flag.

```sh
srijika module disable settings --project . --app api --json
```

Check the project, API, module, action, resulting `enabled` flag and files. The
preview writes nothing. If `changed` is false there is nothing to apply.
Otherwise, use the reviewed `planId` in the same project.

```sh
srijika module disable settings --project . --app api --plan-id DISABLE_PLAN_ID
```

Review the diff and restart the API. Check the disabled route and a route that
must still work. To restore access, preview the reverse change, review it and
replace `ENABLE_PLAN_ID` with its own ID.

```sh
srijika module enable settings --project . --app api --json
srijika module enable settings --project . --app api --plan-id ENABLE_PLAN_ID
```

Restart the API again and check access with an authorized account.

## Scope and compatibility

Only the API's `src/shared/modules/index.ts` and `srijika.modules.json` change.
A version 1 lock from CLI 0.22 without a `disabled` list starts with all installed
routes enabled. Subsequent installs using a CLI that supports activation keep
the list, including when adding a disabled module again. Use that CLI for all
module changes. The first lifecycle change upgrades the lock to version 2.
CLI 0.22 rejects that version, so an older install cannot silently restore routes.

- Module handlers, local edits, resource declarations, migrations and records
  stay in place. Activation runs no migrations and needs no database connection.
- Dashboard pages and links stay visible. Hide them separately if needed.
  Review any custom host that bypasses the managed registry. Direct imports,
  separate routes and scheduled workers can still call the code.
- `auth`, `roles` and `audit` stay enabled. Active consumers require their
  dependencies. Disable consumers first and enable prerequisites first.
  Ejected modules belong to the project. Go, Rust and Python use their own
  host bindings and do not support this command.

## Recover from a rejected or interrupted change

If the plan is stale, review the new file changes and preview again. Restore
missing dependencies, or reconcile changed shared dispatcher files with the
version under source control. Keep custom code in the module or host. Avoid
editing the recorded hashes by hand.

A failed write triggers rollback. If the process stops mid-write or reports an
incomplete rollback, keep the API stopped. Save any local work, inspect adjacent
`.bak` files and restore the registry and lock from the same known good revision.
Preview again before restarting.
