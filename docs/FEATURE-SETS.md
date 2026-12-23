# Install a reviewed feature selection

Use `srijika features --list` to see presets, module names, supported runtimes
and required provider bindings. The `restaurant` preset requests inventory,
notifications, billing and payroll. The planner also includes auth and roles.
On an existing project it keeps previously installed modules in the lock file.
See [feature recipes](FEATURE-RECIPES.md) for recipes covering accounts,
settings, stock and billing, and how to compose them together.

## Preview a restaurant

For a managed TypeScript workspace called `shop`, preview the API changes
from its parent directory. Stop any running API before setup.

```sh
srijika features restaurant --project ./shop --app api --dry-run
srijika features restaurant --project ./shop --app api --json
```

Read the proposed owners, permissions, provider requirements, file statuses
and migration SQL. JSON includes `details`, `providers`, `blockers`,
`files`, `migration` and `planId`. A missing native provider or unsupported
target blocks the selection before generation. The blocked preview shows
the requested resources and requires a new review after you resolve the
problem. A blocked plan has no usable ID.

Use the ID from your own preview after reviewing the changes. The command
checks the current inputs again before writing any source files.

```sh
srijika features restaurant --project ./shop --app api --plan-id <reviewed-id>
```

Use the migration command shown in the preview from the reported API
directory and review its own plan separately. Installing features only writes
project files. It never applies database changes. If the preview requests
server registration, wire the generated modules into the existing host as
described in [editable service modules](MODULES.md).

## Choose your own set

Use one or more module names. A preset can be combined with individual
modules. The planner deduplicates selections and places dependencies first.

```sh
srijika features inventory settings --project ./shop --app api --ui dashboard
srijika features inventory notifications --project ./service --app api --json
```

The first command adds auth and roles on a fresh project. It previews a
settings page for an existing dashboard and skips inventory's page because
that module has no page. Pages are optional and generated only for explicitly
selected TypeScript modules with a page. Omit `--ui` for headless APIs.
For a standalone project initialized with `srijika backend init`, provide
`--project` and omit `--app`.

Go, Rust and Python can combine supported modules using the same workflow.
Choose a managed or hybrid backend with built-in identity. Native notifications
require a delivery binding. File upload requires a storage binding. Configure
the selected entries in `srijika.module-providers.json` as described in
[the module guide](MODULES.md). A TypeScript project can use its local
notification inbox without delivery. Configure `useDelivery` before sending
externally, and `useProvider` or `SRIJIKA_FILE_ROOT` for file storage. The
planner never executes custom provider code to inspect runtime settings.

## Local financial records

The billing and payroll starters currently support TypeScript. Both require
an authenticated owner for reads and writes. Their private tables have no
public CRUD operations. Use synthetic data while customizing these examples.

| Method and path                     | Request and behavior                                                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/_modules/billing/record` | `{"ticket":"T-184","amount_minor":12900,"currency":"INR"}` records a unique ticket. Repeating the ticket returns 409.                             |
| `GET /api/_modules/billing/list`    | Lists the latest 100 ledger entries.                                                                                                              |
| `POST /api/_modules/payroll/save`   | `{"username":"waiter","period":"2026-01","amount_minor":350000,"currency":"INR"}` creates or corrects the record for an active account and month. |
| `GET /api/_modules/payroll/list`    | Lists the latest 100 edited payroll records.                                                                                                      |

Use JSON with integer minor units and a three-letter uppercase currency code.
Billing accepts positive amounts. Payroll accepts zero or higher. Both reject
unknown fields and values above 2,147,483,647. The examples only store records.
They never charge a card, transfer funds or calculate statutory deductions.
Keep payment credentials and bank details outside these requests.

## Customize and repeat safely

Edit `src/shared/modules/billing/index.ts` or
`src/shared/modules/payroll/index.ts` in the API to change business rules.
Review corresponding `src/features/*/*.resource.ts` declarations and
migration previews for field changes. Keep `srijika.modules.json` in version
control. Run the preview again after each change. A repeat with unchanged
templates preserves local edits and identifies them in the file list. A file
collision or conflicting upgrade blocks the complete selection. Resolve it
in source control and request a fresh plan. A reviewed ID is specific to the
selected features and the state of the project.
