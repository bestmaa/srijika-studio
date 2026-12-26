# Check a portable module offline

A portable manifest describes one release of a module. Validation and planning
read local JSON only. You can inspect requirements before you have a service,
database, network connection or package files. Install a [local archive](LOCAL-MODULE-ARCHIVES.md) or choose a module from
the [bundled catalog](MODULE-COMMANDS.md).

To start from existing source, [review a feature for reuse](FEATURE-EXPORT.md).

## Validate a manifest

Save this example as `ledger.json`. The digest represents the UTF-8 bytes of
`export const ledger = [];` followed by a single LF.

```json
{
  "schemaVersion": 1,
  "name": "@shop/ledger",
  "version": "1.0.0",
  "targets": [
    { "target": "typescript", "requires": [] },
    { "target": "go", "requires": ["builtin", "files"] }
  ],
  "dependencies": [],
  "files": [
    {
      "path": "src/ledger.ts",
      "sha256": "d35911ebd395f5ed332babcb76aa6e61831c276382de876fc19845e1eb84a18d"
    }
  ],
  "permissions": ["ledger.read"],
  "resources": ["ledger_entries"],
  "setup": ["Review who can read ledger entries."]
}
```

```sh
srijika module validate ledger.json --json
```

The success response contains `ok: true` and the validated `manifest`. Use a
UTF-8 JSON file up to 1 MiB inside the current directory or the directory selected
by `--project`. Supply a relative path. Symlinks and parent traversal are rejected.

Every field in the example is required. Use empty arrays where appropriate.
Version 1 rejects extra keys at every level and repeated entries within a list.

- `name` accepts a local name or `@scope/name`. Each component starts with a
  lowercase letter and can contain lowercase letters, digits, underscores and
  hyphens, up to 64 characters. `version` is an exact semantic version, up to
  96 characters. A dependency has only `name` and `version`. Each name can
  appear once and cannot refer to the declaring module.
- `targets` lists at least one of `typescript`, `go`, `rust` and `python`.
  Each runtime appears once. Its `requires` list can include `builtin`, `files`,
  `delivery`, `cache` and `queue`.
- `files` declares project-relative paths and lowercase 64-digit SHA-256
  digests. Use forward slashes and ASCII letters, digits, underscores, dots
  and hyphens. Each component starts with a letter, digit or underscore and
  cannot end in a dot. Windows device names and `node_modules` are reserved.
  Limit components to 128 characters and paths to 512.
- `resources` lists owned backend IDs. They start with a lowercase letter and
  use lowercase letters, digits and underscores, up to 63 characters.
  `permissions` lists access labels such as `owner` and `ledger.read`, up to
  128 characters. Use lowercase names separated by dots.
  `setup` lists single-line instructions for reviewers, up to 512 characters each.
  These lists, the files and the dependencies each allow up to 512 entries.

## Plan a selection

Save the following catalog as `catalog.json`. It contains two manifests.
`invoices` depends on an exact release of `@shop/ledger`.

```json
{
  "roots": ["invoices"],
  "manifests": [
    {
      "schemaVersion": 1,
      "name": "invoices",
      "version": "1.1.0",
      "targets": [{ "target": "go", "requires": [] }],
      "dependencies": [{ "name": "@shop/ledger", "version": "1.0.0" }],
      "files": [],
      "permissions": ["invoices.read"],
      "resources": ["invoices"],
      "setup": []
    },
    {
      "schemaVersion": 1,
      "name": "@shop/ledger",
      "version": "1.0.0",
      "targets": [{ "target": "go", "requires": ["builtin", "files"] }],
      "dependencies": [],
      "files": [],
      "permissions": ["ledger.read"],
      "resources": ["ledger_entries"],
      "setup": ["Review who can read ledger entries."]
    }
  ]
}
```

```sh
srijika module plan catalog.json --target go --bindings builtin,files --json
```

The result lists `["@shop/ledger", "invoices"]` in `modules`. Try omitting
`,files` to see the missing binding in `diagnostics`. A blocked plan exits
nonzero with `ok: false` and an empty module list.

A catalog can contain up to 512 valid manifests and must have one unambiguous
definition per name. Choose one or more roots by name. Repeated roots collapse
to one selection. The planner visits roots and their dependencies in lexical
order, placing each dependency before its consumers. Reordering the input
does not change the result. Only reachable modules participate in the checks
for exact pins, cycles, target support, bindings and ownership. Version strings
must match exactly, including any prerelease and build metadata.

Two owners cannot claim the same resource or file, even with identical hashes.
Paths are compared case-insensitively. A file cannot also be a parent directory.

## What a passing check establishes

A passing result confirms that the declarations agree with each other and the
bindings you supplied. Anyone can write a manifest. Verify the publisher,
inspect the package, compare its bytes against independently trusted digests
and review requested permissions before using its code. Neither command reads
the declared files, executes setup steps, grants access, tests a provider or
changes the project. Existing `srijika.modules.json` installation locks and
[feature recipes](FEATURE-SETS.md) keep their own formats.
