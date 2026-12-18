# Check a backend resource

Already have a JavaScript or TypeScript backend? Run [architecture-only checks](BACKEND_ARCHITECTURE_ONLY.md) to inspect ownership and dependencies without adding resource declarations.

Run `pnpm cli:build`, then `pnpm srijika backend check /path/to/api --json` from this repository. The directory must contain `src/features`. The command reads resource declarations and TypeScript sources, returns the versioned model on success and exits with status 1 on diagnostics. It reads declarations as syntax. It has no database or runtime dependency.

The [Rust](BACKEND_RUST_DECLARATIONS.md), [Go](BACKEND_GO_DECLARATIONS.md) and [Python](BACKEND_PYTHON_DECLARATIONS.md) declaration guides show how to replace a TypeScript resource and compare the client and migration plan. Keep one declaration per resource.

For a generator that needs portable JSON, see the [backend intermediate representation](BACKEND_IR.md). Existing consumers of `backend check --json` can keep their current reader.

Use [backend generation](BACKEND_GENERATION.md) to preview server files, inspect their source references and apply a reviewed plan.

Save this example at `src/features/orders/orders.resource.ts`.

```ts
export default {
  id: 'orders',
  fields: {
    id: { type: 'uuid', primary: true },
    note: { type: 'text', writable: true, filter: true },
  },
  operations: { read: { policy: 'staff' }, list: { policy: 'staff' } },
} as const;
```

Field types are `uuid`, `text`, `integer`, `boolean` and `timestamp`. Use boolean flags for `primary`, `required`, `unique`, `private`, `writable`, `filter` and `sort`. A relation uses `references: 'customers.id'` and must point to a primary or unique field of the same type. The server owns the primary UUID field `id`. Built-in operations are list, read, create, update and delete. Other operation names receive a POST route and default to an owner-local `operations/<name>/<name>.action.ts`. Each operation declares its policy.

Use [target-specific bindings](BACKEND_BINDINGS.md) to select a different implementation file or register additional paths. Inspect the operation, policy and route owners with `srijika backend bindings [directory] --json`.

Keep handwritten files within 28 meaningful lines. For a large schema, default-import a literal field group from `./fields/<name>.fields` and spread it inside `fields`. Keys must be unique after composition.

The [backend analyzer](BACKEND_ANALYZERS.md) checks feature and operation boundaries for relative imports and local aliases, including literal lazy imports, re-exports, type imports and CommonJS references. Import another shared capability through its directory or its public `index.ts` entry. Runtime dependencies among shared capabilities must be acyclic. Put generated client code outside the server source root. The command only reads files, so checking leaves handwritten actions intact.

Diagnostics include a stable code, project-relative file, 1-based line and column, and a half-open UTF-16 offset range. `backend/syntax` identifies malformed TypeScript, `backend/declaration` a malformed resource or missing action, `backend/path` a duplicate source path, `backend/import` an ownership crossing, `backend/shared-cycle` a runtime cycle among shared capabilities, `backend/relation` an unresolved or incompatible target and `backend/line-limit` the first excess line.
