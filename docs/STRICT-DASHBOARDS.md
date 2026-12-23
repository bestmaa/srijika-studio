# Generate a typed admin and seller dashboard

Use a CLI build that lists `--strict` under `backend workspace create`. The
setting applies to all generated Next.js apps. It also works with a native
API whenever the selected HTTP adapter supports dashboards. Each app stays
independently buildable.

```sh
srijika backend workspace create shop --strict --target typescript --mode hybrid --database sqlite --apps admin,seller
cd shop
pnpm install
srijika workspace check . --strict
pnpm --filter admin build
pnpm --filter seller build
```

Review the migration plan before starting the API. The [workspace
guide](BACKEND_WORKSPACE.md) covers the API origin and per-app ports. The
[admin guide](BACKEND_ADMIN.md) covers sign-in, team permissions and mounting
the admin. The seller page reads Orders on the server using
`ORDERS_READ_TOKEN`. Configure the same private service credential on the API
and the seller server. Keep it out of browser code.

## Follow a change

| Location                              | Responsibility                                                         |
| ------------------------------------- | ---------------------------------------------------------------------- |
| `apps/api/src/features/orders`        | Resource fields, permissions and business operations                   |
| `packages/api-client`                 | Exported public client, runtime validation and TypeScript declarations |
| `apps/admin/lib/contracts.ts`         | Record fields, operations, capabilities and graph types                |
| `apps/admin/lib/resource.ts`          | Resolves dynamic resource names against the generated client           |
| `apps/admin/components/Customize.tsx` | Editable extension point for each resource and record                  |
| `apps/admin/components/team`          | Typed account, department, role and activity forms                     |
| `apps/seller/app/page.tsx`            | Calls the typed Orders client in a server component                    |

The client package ships JavaScript and declarations as build artifacts.
Application pages, forms, server actions and configuration use TypeScript.
The generated config enables `strict`, `noUncheckedIndexedAccess` and
`exactOptionalPropertyTypes`. Run `pnpm --filter admin typecheck` for a quick
compiler check. The [strict workspace check](STRICT-WORKSPACES.md) also
verifies API architecture and catches untyped or excluded sources.

To add another app with the same settings, run the following from the workspace.

```sh
srijika backend workspace add . --app operations
pnpm install
srijika workspace check . --strict --project-id operations
```

The selection lives in `srijika.backend.json`. The existing admin and seller
files stay intact. Run the full check without a project ID before merging.

## Adopt strict mode without replacing local work

Omit `--strict` for the existing JavaScript dashboard workflow, or omit
`--apps` for an API with independent consumers. Existing JavaScript apps
are not converted in place.

1. Commit local changes. Recreate the same target, adapter, database and apps
   with `--strict` in a separate directory. When replaying a config, edit a
   copy to contain `"strict": true` and pass only `--config` with that copy.
2. Compare each app with the fresh template. Bring over its type dependencies,
   TypeScript config and contracts. Port custom JSX and logic one file at a
   time. Preserve custom policy checks, links, mount points and branding.
3. Refresh the public client against your actual API contract. Keep custom
   fields and operations aligned with those declarations. Do not copy a
   sample database or credentials.
4. Set `"strict": true` in the original selection file for future additions.
   Install dependencies, run the complete strict check, build every app,
   and exercise authorized and denied routes with test users.
