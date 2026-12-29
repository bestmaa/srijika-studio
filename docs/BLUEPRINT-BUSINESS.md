# Business starters

Restaurant, commerce, CRM and SaaS blueprints create a managed SQLite API,
an admin workspace, generated contracts and an editable sample workflow.
The workflow uses the existing owner setup and route permissions. Give staff
read access before assigning any operation that changes a record.

| Blueprint  | Sample                                | Operation                 |
| ---------- | ------------------------------------- | ------------------------- |
| Restaurant | Kitchen tickets with a table name     | Mark the ticket served    |
| Commerce   | Checkout records with a customer name | Confirm the checkout      |
| CRM        | Leads with a company name             | Qualify the lead          |
| SaaS       | Workspaces with a plan name           | Activate the subscription |

Additional blueprint owners have their own resource, screen and archive
operation. Additional dashboards use the workspace's existing dashboard
starter. Commerce records a confirmation in the local example. Add payment
processing and tax calculations separately if your application needs them.

## Run the sample

Install workspace dependencies and review the SQLite schema plan.

```sh
pnpm install
pnpm --filter api exec srijika backend setup . --json
pnpm --filter api exec srijika backend setup . --apply "$PLAN_ID"
```

Use the `planId` from the first command for `PLAN_ID`. Start the API with
`pnpm --filter api dev` and the admin with `pnpm --filter admin dev`. If both
default to port 3000, use `pnpm --filter admin dev --port 3001`. Open the admin
mount, finish the owner setup, and open `/admin/product` on the admin server.
Pick a workflow, create its record and run the action. The resource route shows
the same saved status on the next read.

The Team access screen manages route permissions. The generated check creates
an owner and a read-only account in a fresh temporary SQLite project, sends
requests through the existing service adapter, and checks that the owner can
create and advance each record. It also checks that guests and read-only
accounts cannot make those changes. The TypeScript tests are included in the
API type check and run through Node's TypeScript stripping option.

```sh
pnpm --filter api test:product
```

## Adapt or remove a sample

Edit the resource and the operation in `apps/api/src/features/<resource>` and
the screen in `apps/admin/src/features/<owner>`. Backend resource IDs use
underscores where dashboard owner IDs use hyphens. The dashboard route and its
server actions are in `apps/admin/app/product/<owner>`. After changing the
schema, review a new setup plan and refresh the generated client against the
same API contract. See the generated `PRODUCT.md` for the specific workflow.

To remove the sample, remove its resource, operation, server binding,
screen, and route, then adjust the generated test and client. Review the data
before applying a migration that would retire a table. Remove a compatible
module through its own lifecycle commands if your application no longer
uses it.

If the screen shows an access message, first sign in through the admin mount
and check the relevant route permissions. If setup rejects a saved plan,
preview again and apply the newly reviewed plan. A failed generation should
be retried with a fresh approval in the blueprint command.
