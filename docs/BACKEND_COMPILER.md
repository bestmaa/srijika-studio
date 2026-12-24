# Check a backend resource

Already have a JavaScript or TypeScript backend? Run [architecture-only checks](BACKEND_ARCHITECTURE_ONLY.md) to inspect ownership and dependencies without adding resource declarations.

Run `pnpm cli:build`, then `pnpm srijika backend check /path/to/api --json` from this repository. The directory must contain `src/features`. The command reads resource declarations and TypeScript sources, returns the versioned model on success and exits with status 1 on diagnostics. It reads declarations as syntax. It has no database or runtime dependency.

The [Rust](BACKEND_RUST_DECLARATIONS.md), [Go](BACKEND_GO_DECLARATIONS.md) and [Python](BACKEND_PYTHON_DECLARATIONS.md) declaration guides show how to replace a TypeScript resource and compare the client and migration plan. Keep one declaration per resource.

For a generator that needs portable JSON, see the [backend intermediate representation](BACKEND_IR.md). Existing consumers of `backend check --json` can keep their current reader.

Use [backend generation](BACKEND_GENERATION.md) to preview server files, inspect their source references and apply a reviewed plan.

## Verify a change with a small report

Run these commands from your API root. The first prints a single JSON object. The second gives full detail if you need the model or the remaining findings.

```sh
srijika backend check --json --summary
srijika backend check --json
```

A successful check of one resource returns this version 1 report.

```json
{
  "version": 1,
  "status": "passed",
  "resourceCount": 1,
  "diagnosticCount": 0,
  "diagnostics": [],
  "truncated": false,
  "detail": "srijika backend check --json"
}
```

- Only `passed` exits 0. A `failed` report exits 1 and counts **all** diagnostics. A check that cannot finish, for example when the source root cannot be read, reports `incomplete` and exits 1. Missing counts are `null`. Treat a missing report or a nonzero exit as a failed verification.
- The first eight findings retain their source positions. Code, file and message are capped at 80, 240 and 320 UTF-16 units respectively. `truncated` covers both omitted findings and shortened text. Use the detail command from the same API root. If you passed a directory, repeat it when removing `--summary`.
- This option runs the full declaration check. Architecture-only and partial package checks keep their own reports. Plain text and full JSON stay unchanged.

### Reproduce the comparison

From the repository root run `pnpm cli:build` and `node --experimental-strip-types packages/cli/test/backend-summary-bench.mts`. The fixture writes 64 public example resources and then breaks one field in each. Each invocation starts a new process. The first sample per mode is separate from the median of five more runs with alternating order. File system caches are left alone.

| Fixture | Report  | UTF-8 bytes | Estimated tokens | First ms | Repeat median ms |
| ------- | ------- | ----------: | ---------------: | -------: | ---------------: |
| Clean   | Full    |      72,548 |           24,183 |      539 |              584 |
| Clean   | Summary |         145 |               49 |      532 |              533 |
| Broken  | Full    |      14,038 |            4,680 |      531 |              533 |
| Broken  | Summary |       1,366 |              456 |      530 |              539 |

One Linux run with Node.js 22.23.4. Bytes exclude the final newline. Estimates round bytes divided by three up to the next integer. Actual model usage was unavailable. The consistent gain was a smaller response. Timings include startup and checking and varied in both directions.

## Declare a resource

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
