# Compose a reusable feature recipe

In Srijika CLI 0.16.0, a feature recipe is a named selection of editable
service modules. Select a recipe, combine several recipes, or add individual
modules to the same installation plan.

```sh
srijika features --list
srijika features --list --json
```

The JSON listing includes `recipes`, the existing `sets` presets, and the
individual `modules`. Each recipe describes the requested modules, additional
module prerequisites, supported backend targets, required native bindings,
available UI pages and runtime setup steps. TypeScript, Go, Rust and Python
support can differ across modules in a single recipe.

| Recipe              | Builds with                                                          |
| ------------------- | -------------------------------------------------------------------- |
| `account`           | Owner initialization, authentication, account management and roles   |
| `settings-crud`     | Owner-managed branding settings with read, save and reset operations |
| `inventory-catalog` | Stock units, locations, items, balances and movement history         |
| `billing-ledger`    | Owner-managed local billing records with unique ticket IDs           |
| `restaurant`        | Inventory, notifications, billing and payroll modules                |

The settings recipe provides CRUD for a fixed settings schema. For a new
business entity with its own fields and enabled operations, follow the
[resource workflow](RESOURCE-WORKFLOW.md). The inventory recipe includes
item registration and a stock ledger. Billing stores local sales records.
Payment capture, invoicing rules and tax calculation belong in your
application's own code.

## Review and apply

Initialize a managed or hybrid API first. In a service workspace, select its
API explicitly with `--app`. Native backends require built-in identity and
the providers and backend setup listed for their target. Use `--ui` with an
existing TypeScript workspace dashboard to request pages supplied by selected
modules.

For example, combine account management and the settings editor with the
audit module in one existing service workspace.

```sh
srijika features account settings-crud audit --project ./shop --app api --ui dashboard --dry-run
srijika features account settings-crud audit --project ./shop --app api --ui dashboard --json
```

The preview deduplicates modules and resolves their dependencies. Review the
permissions, resources, provider requirements, proposed files and migration.
A `planId` appears only if the complete selection is installable. If a file
conflicts, resolve the named collision and preview again. Applying a stale or
blocked plan fails before installation.

```sh
srijika features account settings-crud audit --project ./shop --app api --ui dashboard --plan-id <reviewed-id>
```

Use the same recipe and module selection and the same API and UI options for
apply. Installation writes the reviewed files and updates
`srijika.modules.json`. Review server registration where the preview asks for
it, configure the first owner and any required providers, and preview and
apply the database changes separately following the
[module installation guide](MODULES.md). Run your application checks and
verify the resulting routes with your project's tests.

## Reuse and extension

Repeat a preview in the same project to see the current state. Unchanged
generated files are retained, and local edits are preserved or reported as
conflicts if they overlap changed templates. Additional recipes can share
already-installed modules and their ownership boundaries.

To compose an application-specific selection, list existing module names
alongside recipes in the `features` command. Business logic extensions live
in the installed API modules or in your own resource declarations and
operations. Keep the module lock in version control.

For a reusable recipe distributed with the CLI, add an entry to
[`recipes.ts`](../packages/developer-engine/src/backend/modules/recipes.ts)
with a unique identifier, title, description, module names and setup notes.
Use the existing module catalog and dependency ordering. Recipe support is
calculated from the selected modules. Add coverage for preview, reviewed
apply, repetition and conflicts, including the intended backend targets.
