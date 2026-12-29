# Plan a product blueprint

Preview a starter before creating files. Choose a new, lowercase directory
name under an existing local directory. This example previews a restaurant.

```sh
srijika create shop --blueprint restaurant --json
```

Review the destination, expanded blueprint, owner order, module versions,
permissions, contracts and verification steps. Copy the **top-level**
`planId` into the creation command.

```sh
srijika create shop --blueprint restaurant --apply <planId> --json
```

The CLI approval covers the destination, generator version, resolved plan
and original manifest contents when using a file. The inner `plan.id`
identifies the resolved definition. It stays the same across equivalent
input orderings and is useful for comparing plans across destinations.
Changing the destination or editing the input file requires a new preview.

## Choose a starter

| ID           | Primary owner                     | Product profile | Included capabilities                             |
| ------------ | --------------------------------- | --------------- | ------------------------------------------------- |
| `restaurant` | `orders`                          | `restaurant`    | Stock, notifications, billing and payroll records |
| `commerce`   | `checkout`                        | `e-commerce`    | Inventory and a local billing ledger              |
| `crm`        | `leads`                           | `crm`           | Lead qualification and reporting                  |
| `saas`       | `subscriptions`                   | `saas`          | Onboarding, settings and a local billing ledger   |
| `game`       | `trail`                           | `game`          | Tile puzzle with the Phaser or vanilla option     |
| `custom`     | `lantern`, `sculpture` or `trail` | `custom`        | Vanilla, Three.js or Phaser browser starter       |

The four service starters use the TypeScript target with SQLite, an API,
the admin dashboard, account access, roles and audit. Browser starters have
no API or service modules. Existing backend generators have separate native
targets. Product creation currently accepts only `target: "typescript"`.

## Adapt a manifest

Save this example as `srijika.blueprint.json` outside the destination.

```json
{
  "version": 1,
  "id": "commerce",
  "apps": ["admin", "storefront"],
  "modules": ["settings-crud"],
  "owners": ["checkout", "dispatch"],
  "dependencies": { "dispatch": ["checkout"] },
  "libraries": ["@shop/maps/legend"]
}
```

```sh
srijika create shop --blueprint ./srijika.blueprint.json --json
srijika create shop --blueprint ./srijika.blueprint.json --apply <planId> --json
```

- `version` and `id` are required. Unknown fields, duplicate JSON keys and
  executable setup or verification directives are rejected.
- `apps` replaces the dashboard list. Keep `admin` for a service and omit
  the implicit API. Browser projects use an empty list.
- `modules` adds built-in modules or feature recipes. The planner expands
  recipes, includes mandatory dependencies once, and orders prerequisites
  before consumers. Removing an extra selection leaves the preset intact.
- `owners` replaces the owner list. Include the primary owner. Each key in
  `dependencies` names an owner and lists its prerequisites. Every target
  must exist and the graph must be acyclic. An owner cannot collide with
  a service resource after conversion of hyphens to underscores.
- `profile` selects a [product policy](PRODUCT-PROFILES.md). The generator
  supplies the concrete directories for the starter.
- `engine` selects `vanilla`, `three` or `phaser` for a custom browser project.
  The owners are `lantern`, `sculpture` and `trail` respectively. A game
  defaults to `phaser` and supports `vanilla` with the same `trail` owner.
  Service plans leave this field at `vanilla`.
- `libraries` records exact package names or subpaths for review. The
  selected browser engine package is included automatically when applicable.
  Additional names record intent and require explicit version selection
  and setup. The planner never installs packages or contacts a registry.

A manifest and its expanded form must each fit in 64 KiB. Lists have up
to 32 distinct items. Use lowercase kebab-case app and owner names up to
40 characters. Paths, reserved names and vendor directories are invalid IDs.

## Portable references

A local manifest can carry a pinned `reference`. This example is shared
with the Hub fixture in `fixtures/blueprint-v1.json`. Its copy in this
repository is in `packages/developer-engine/test/fixtures/blueprint-v1.json`.

```json
{
  "schemaVersion": 1,
  "blueprint": "restaurant",
  "target": "typescript",
  "bindings": [],
  "modules": [{ "name": "@shop/inventory", "version": "1.0.0" }]
}
```

Use the object as the value of `reference` inside a restaurant blueprint.
It must match the local product ID and target. A reference holds 1–64
unique package names with exact semantic versions and a list of required
bindings from `builtin`, `files`, `cache`, `delivery` and `queue`. Independent
references may describe TypeScript, Rust, Go or Python. Validation checks
the metadata only. Access, release compatibility and installation require
separate review. A portable package never replaces a built-in module by name.

## Verify and recover

The generated project contains its editable `srijika.blueprint.json` and
`srijika.blueprint.lock.json` with the reviewed definition and contracts.
Follow its README for dependencies and database setup before running the
verification steps listed by the plan. Review provider settings separately.
A local billing example does not process payments.

A stale approval or an existing destination stops creation. Inspect the
destination before retrying. Keep any existing edits, choose a fresh
directory and preview again. To try a different configuration, edit a copy
of the manifest and preview that file against a new destination.

To verify the planner from the repository root, run the focused tests.
They cover each starter, deterministic expansion, cycle rejection,
malformed input, stale approvals and the portable reference.

```sh
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/blueprints.test.ts
```
