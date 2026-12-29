# Planning product work

A version 1 work goal describes the project and the capabilities to check. The developer engine turns it into an ordered task list without reading the checkout, installing modules or running commands. Review unresolved tasks and write approvals before using a runner.

## New project

```json
{
  "version": 1,
  "project": "new",
  "blueprint": "commerce",
  "mode": "balanced",
  "requirements": [
    { "id": "accounts", "capability": "account" },
    { "id": "stock", "capability": "inventory", "depends": ["accounts"] }
  ]
}
```

The first task requests approval to create the commerce starter. Both capabilities are included in its module selection. The plan schedules an account inspection, then an inventory inspection. Final verification depends on all three tasks.

Choose one registered [product blueprint](PRODUCT-BLUEPRINTS.md) for a new project. The presets are `restaurant`, `commerce`, `crm`, `saas`, `game` and `custom`. The plan records the blueprint revision and the selected module names, versions and revisions. A request for an additional module outside the preset becomes manual work. Review that installation separately.

## Existing project

```json
{
  "version": 1,
  "project": "existing",
  "mode": "deep",
  "changed": ["public/src/features/trail/session.js"],
  "requirements": [{ "id": "compiler-fix", "capability": "repair" }]
}
```

An existing project starts with inspection. The optional repair needs a separate review of proposed changes. Final verification follows the repair. The caller selects the checkout and confirms the current source revision. A path list alone cannot establish what changed. Omit `blueprint` for existing work. Requests for specific modules stay manual until a local review confirms the installed versions, target and permissions.

## Inspect a plan

```ts
import { parseProductWorkJson, planProductWork } from '@srijika/developer-engine';

const goal = parseProductWorkJson(source);
const plan = planProductWork(goal);
console.table(
  plan.tasks.map(({ id, operation, approval, depends }) => ({
    id,
    operation,
    approval,
    depends: depends.join(', '),
  })),
);
console.log(plan.unresolved);
```

`planProductWork` also accepts a plain object. Its `id` binds the normalized goal, operations, dependencies and selected generator revisions. Input order and repeated identical requests do not affect the ID. Replan after editing the goal. The ID does not approve a destination, file diff, budget or source revision.

| Field          | Meaning                                                                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `mode`         | Optional `economy`, `balanced` (default) or `deep`. Economy sends repair requests to manual review.                                          |
| `changed`      | Up to 64 exact project-relative paths for an existing project, each up to 512 characters. Use forward slashes and consistent spelling.       |
| `requirements` | Up to 62 entries. Each needs an `id` and `capability`. Optional `depends` names prerequisite requirement IDs.                                |
| `capability`   | Use `inspect`, `verify`, `repair`, the selected starter or a catalog module or recipe. Unknown names produce manual tasks.                   |
| `approval`     | Output only. `required` marks a proposed write, `manual` marks unresolved work and `none` means no write approval is requested by that task. |

IDs and capability names begin with a lowercase letter and use lowercase letters, digits and single internal hyphens or underscores. Each is at most 48 characters. A goal fits in 64 KiB. Unknown fields, duplicate JSON keys, missing prerequisites and cycles are errors. The planner combines requests for the same capability, retains their dependencies and checks again for cycles after adding module prerequisites.

The graph contains at most 64 tasks. The terminal `verify` task depends on every other task. A manual task remains in `unresolved` and prevents a completed result until the requirement is resolved. An inspection records what to check. Actual execution and verification evidence belong to the runner. Keep credentials, provider selection and [work policy limits](WORK-POLICY.md) outside goal files.
