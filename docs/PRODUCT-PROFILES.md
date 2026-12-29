# Product profiles

A product profile adds structural checks for JavaScript and TypeScript owners,
shared code and their tests. It runs alongside the project's existing architecture
checks. Each finding includes a rule ID, relative file, line, column, explanation
and suggested fix. The checker parses saved text without importing project code,
installing packages or running tests.

## Start with a preset

Save `srijika.rules.json` at the project root. For example, a store can start
with this file.

```json
{
  "version": 2,
  "profile": "e-commerce"
}
```

For a checkout domain, put its implementation in
`src/domains/checkout/price.ts`. A matching `tests/checkout/price.test.ts`
can import it with `import '../../src/domains/checkout/price';`. Code in
`src/domains/catalog` cannot import checkout internals. Move a contract needed
by both owners to `src/shared` when the underlying project rules permit it.

Inspect the resolved policy before running a project check. For a workspace,
select one application to see its own settings.

```sh
srijika policy ./shop --json
srijika policy ./workspace --app storefront --json
srijika check ./shop --code
```

| Profile      | Owner directories under |  Example implementation | Intended separation                        |
| ------------ | ----------------------- | ----------------------: | ------------------------------------------ |
| `game`       | `src/systems`           |       `physics/step.ts` | Gameplay systems, simulation and rendering |
| `saas`       | `src/features`          | `subscriptions/plan.ts` | Tenant-facing features                     |
| `e-commerce` | `src/domains`           |     `checkout/price.ts` | Catalog, checkout and fulfillment          |
| `restaurant` | `src/stations`          |     `kitchen/ticket.ts` | Ordering, kitchen and counter              |
| `healthcare` | `src/workflows`         |        `intake/form.ts` | Intake, scheduling and records             |
| `crm`        | `src/modules`           |   `leads/assignment.ts` | Customers, leads and deals                 |
| `api`        | `src/features`          |     `orders/handler.ts` | Service features and handlers              |
| `custom`     | Required `ownersRoot`   |       `orders/price.ts` | Project-defined owners                     |

Every profile defaults to **28 meaningful lines per file**.
If the existing project uses a different folder layout, set `ownersRoot`
to match it. For example, an e-commerce project with `src/features` can
keep that folder and use the e-commerce guidance. See the
[check commands](PRODUCT-POLICY-CHECKS.md) for workspace and backend usage.

The examples describe intended boundaries. The checker does not require
specific business modules, frameworks or package choices. In particular,
a passing healthcare profile establishes no privacy or regulatory guarantee.

## Customize paths and dependencies

```json
{
  "version": 2,
  "profile": "custom",
  "ownersRoot": "modules",
  "sharedRoot": "common",
  "maxMeaningfulLines": 80,
  "tests": { "root": "checks" },
  "libraries": {
    "allow": ["@demo/maps", "react"],
    "deny": ["old-ui"]
  }
}
```

This configuration maps `modules/venue/map.ts` to the owner `venue`.
A file such as `checks/venue/map.spec.ts` must directly import a module of
that owner. To replace a package, update the lists and the project imports.
Each package name covers its subpaths, so `@demo/maps/geo` is allowed.
Use exact package names without versions, globs or subpaths. An omitted or
empty allow list permits any external package except those explicitly denied.
An entry in both lists is invalid. Runtime built-ins are outside these lists.

### Precedence and migration

1. Without a rules file, product checks are inactive. Existing version 1
   backend line limits continue to work without opting in.
2. In version 2, `profile` supplies the owner root and the default 28-line budget. Other
   defaults are `enabled: true`, `sharedRoot: "src/shared"`,
   `tests: { "root": "tests" }` and empty package lists.
3. Explicit fields override their preset values. Use `tests: false` to skip
   test mapping or `enabled: false` to skip all product source checks. The
   configuration is validated even when disabled. Each project uses its own
   root file. A parent policy does not propagate into a nested project.
4. Project ownership, compiler and backend rules continue to apply independently.
   Raising a product budget never raises a backend limit. To migrate an existing
   version 1 exception of 80 meaningful lines, carry it over explicitly under
   `backend`. Removing that override restores the backend default of 28.
   Disabling product checks leaves the explicit backend setting in force.

```json
{
  "version": 2,
  "profile": "api",
  "maxMeaningfulLines": 80,
  "backend": { "maxMeaningfulLines": 80 }
}
```

### Resolve findings

| Rule                        | Purpose and next step                                                                                                                                                                                 |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `product/owner-layout`      | Provide at least one implementation file inside a named direct child of `ownersRoot`. Put mapped tests inside a named test directory.                                                                 |
| `product/ownership`         | Keep private imports, including type imports, in the same owner. Shared code cannot import private implementations. Production code cannot import mapped tests.                                       |
| `product/line-limit`        | Split at the first excess meaningful line. The same parser counts lines for scripts in all three roots and skips blank and comment-only lines.                                                        |
| `product/missing-test`      | Provide a `.test` or `.spec` script under the matching test directory with a direct, non-type-only import of an owner implementation. Run the test suite separately to check assertions and behavior. |
| `product/library`           | Replace the prohibited package or review the project allow and deny lists.                                                                                                                            |
| `product/unresolved-import` | Replace computed or ambiguous references with a literal package or a unique local script target inside the configured roots.                                                                          |
| `product/syntax`            | Repair the source syntax before relying on its import analysis.                                                                                                                                       |
| `product/unsupported`       | Use the corresponding native architecture checks for Python, Go and Rust sources. Select script directories for product checks.                                                                       |

The checker uses local package and TypeScript resolution settings. Inherited
compiler configuration is unsupported. Declare aliases directly in
`tsconfig.json` or `jsconfig.json`. These are structural import and layout
checks. They cannot establish runtime behavior, test quality or application
security.

## Limits and recovery

Use strict UTF-8 JSON up to 4,096 bytes. Unknown or repeated fields,
conflicting package choices and malformed settings fail validation. Choose
a meaningful-line budget from 1 to 262,144 and up to 64 unique package
names per list. Directory paths are project-relative, use forward slashes
and cannot overlap, traverse a parent or use generated and vendor directories.
Use unlinked local files. Fix a reported policy field and repeat the policy
command before running checks again.

Only configured roots are scanned. Nested Srijika projects and ignored
build and dependency directories are skipped. Each scan is bounded to
4,096 source files, 32,768 directory entries, 32 directory levels, 512 KiB
per file and 16 MiB of source. Reports retain the first 500 findings and
mark additional results with `truncated`. Narrow the roots or split an
oversized project into separately checked applications.

To reproduce the preset, custom layout, migration and failure checks from
the repository root, run the focused suite.

```sh
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/product-rules.test.ts test/backend-rules.test.ts
```
