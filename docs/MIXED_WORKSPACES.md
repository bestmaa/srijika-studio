# Register independent apps in an existing repository

Use a version 3 registry when two apps share a parent directory but have
independent release cycles. This is optional. Existing version 1 frontend
registries and version 2 services keep their formats and owners.

## Adopt without moving source

1. Run `srijika workspace discover . --json` from the unmarked parent.
   Save the results outside the project. Check each API directly before
   adopting it. For duplicate names, select the exact path such as
   `--app ./south/api`. Record an expected field and its source.
2. Keep each existing service manifest in its own directory. If this
   parent already owns a version 1 or 2 manifest, choose a different
   parent or keep that workspace. Do not replace an existing manifest.
3. Create a new `srijika.workspace.json` at the unmarked parent. Include
   every independent root you want to select from it. Entries are explicit.
   Projects omitted from this registry stay out of its discovery results.

```json
{
  "version": 3,
  "apps": [
    { "id": "shop", "kind": "react", "root": "north/web", "mount": "/shop" },
    { "id": "portal", "kind": "react", "root": "south/web" },
    { "id": "stock", "kind": "api", "root": "north/api", "databaseRef": "inventory" },
    { "id": "orders", "kind": "api", "root": "south/api", "databaseRef": "sales" },
    { "id": "types", "kind": "package", "root": "packages/types" },
    { "id": "shop-service", "kind": "service", "root": "services/shop", "databaseRef": "sales" }
  ]
}
```

4. Run discovery again. Expect `source` to be `mixed`. Check the returned
   IDs, paths and service members. The following example assumes the orders
   API declares the field `note` and the package contains `src/types.ts`.

```sh
srijika workspace discover . --json
srijika context orders/field/note --project south/api --json
srijika context orders/field/note --project . --app orders --json
srijika context file:src/types.ts --project . --app types
srijika context --graph --project . --app shop-service
```

The two field queries should agree. For a connection at the parent, run
`srijika-mcp --profile context --project .`. Call `srijika_workspace_discover`
with `{}`, then `srijika_context` with
`{"app":"orders","selector":"orders/field/note"}`. The service ID selects
the entire nested service. Use service-relative file paths inside it.
Selecting its internal API path as an independent app is rejected.

## Inspect and check the registry

For an existing Rust application and a separate React site, keep this file
at `apps/srijika.workspace.json`. Each path is relative to that file.

```json
{
  "version": 3,
  "apps": [
    { "root": "api", "kind": "api", "id": "api" },
    { "root": "web", "kind": "react", "id": "web" }
  ]
}
```

Keep `srijika.rust.json` in the standalone Rust root for architecture-only
analysis and `srijika.config.json` in the React root. From the parent of
`apps`, run these commands.

```sh
srijika workspace inspect apps --json
srijika workspace check apps --json
srijika workspace check apps --project-id web
```

Inspection verifies the registry and lists IDs, roots, kinds, declared
mounts and service members. Use `--project-id` on either command to select a
registered ID. All paths and markers are validated before selection. A
bad ID or invalid registry exits with status 1. JSON reports put registry
errors in `diagnostics` and per-app findings in `apps[].diagnostics`.

The ordinary check runs no project scripts or native compilers. Its
`apps[].checks` records the precise scope for each root.

| Kind      | Checks                                                                             |
| --------- | ---------------------------------------------------------------------------------- |
| `api`     | Architecture for the selected language and declarations for managed or hybrid APIs |
| `react`   | Ownership, adoption coverage and visual compatibility                              |
| `browser` | Browser architecture and the configured JavaScript checks                          |
| `service` | Service boundaries and the service API check                                       |
| `package` | Registered boundary and package marker only                                        |

The check returns a nonzero exit status if any selected root fails.
Use the [build plan](WORKSPACE-BUILD.md) for reviewed build scripts.

## Ownership and limits

- Each stable ID starts with a lowercase letter and uses lowercase letters,
  digits and single hyphens between words. Keep it within 64 characters.
  Choose different IDs for equal basenames. You can also select a registered
  path with `./`. IDs remain unchanged when you edit paths during a move.
- The manifest accepts 1 to 128 disjoint roots within 12 levels and 512
  characters each. The whole file is limited to 256 KiB. Absolute paths,
  symlinks, traversal, ignored directories, duplicate IDs, case-insensitive
  overlaps and entries beneath another marked project are rejected.
- `api`, `react` and `browser` use the markers from [workspace discovery](WORKSPACE-DISCOVERY.md).
  A `service` points to a version 2 root. Membership comes from that service's
  manifest. A shared `package` has a package.json, Cargo.toml, go.mod or
  pyproject.toml. Single-package file context covers JavaScript and
  TypeScript packages with a package.json.
- Optional `databaseRef` is a short ID on a service or API. Equal IDs
  describe a shared database. The owning project retains its own driver
  and credentials. No connection, schema update or migration runs.
- Optional `mount` is a local URL path. Optional `editor` contains a short
  `label` and a six-digit hex `color` such as `#004466`. Discovery excludes
  editor settings. Keep private data out of all registry metadata.

For affected builds and release checks across the registered roots, use the
[workspace build plan](WORKSPACE-BUILD.md).

## Roll back

If an expected root is missing, check its markers, ID, kind and path before
continuing. Move only the new parent manifest to a location outside the
tree and repeat discovery. Verify the original field directly. Keep all
nested manifests and application files in place.

## Reproduce the comparison

From the source repository on Linux run
`SRIJIKA_MIXED_BENCHMARK=1 pnpm exec vitest run tests/unit/mixed-workspace.unit.test.ts`.
The fixture adds 1,001 unrelated directories. On Node 22.23.4 the unmarked
scan found five marked roots, including two pairs with repeated basenames.
The registry made all six roots addressable by unique IDs, including the
shared package. All six CLI and MCP queries agreed. The field response and
the hash of all existing files remained unchanged.

| Discovery                     | First call | Median of five repeats |
| ----------------------------- | ---------: | ---------------------: |
| Walk the unmarked tree        |   1,296 ms |               1,274 ms |
| Validate six registered roots |      39 ms |                  41 ms |

These are in-process timings on one machine. Registered discovery checks
known paths only. To find newly added roots, review the tree separately.
