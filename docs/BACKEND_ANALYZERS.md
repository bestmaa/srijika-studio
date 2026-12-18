# Check backend ownership across modules

Run [`srijika backend check`](BACKEND_COMPILER.md) in the API directory. The TypeScript analyzer reads source syntax and local alias settings without starting the application. The shared evaluator checks the line budget, ownership and runtime cycles.

For a standalone service, the [architecture-only check](BACKEND_ARCHITECTURE_ONLY.md) also reports dependency targets and treats unresolved local imports as diagnostics. See [Rust architecture checks](BACKEND_RUST_ARCHITECTURE.md) for Cargo aliases, module visibility, conditional compilation and macro dependencies.

See [Go architecture checks](BACKEND_GO_ARCHITECTURE.md) for package boundaries, local replacements, workspaces and build tags. See [Python architecture checks](BACKEND_PYTHON_ARCHITECTURE.md) for relative imports, public package exports and reviewed dynamic imports.

## Keep code with its owner

Consider a helper in `src/features/orders/operations/cancel/parts/refund.ts`.

- The cancellation action can import this private part. A sibling operation or a different feature cannot. Move code used by several Orders operations to the Orders feature root.
- If Billing also needs the helper, move the reusable calculation to `src/shared/money` and expose it through `index.ts`. Other owners must use the public entry. Re-exporting a private file from another owner also crosses the boundary.
- Keep local references inside `src/`. Type-only references obey the same privacy rules. A runtime cycle between shared capabilities produces `backend/shared-cycle`. Type-only imports do not form runtime cycles.

Handwritten files can contain **28 meaningful lines**. In TypeScript, blank lines and comment-only lines do not count. A closing brace counts, as does each nonblank line of a multiline literal. With 28 single-line declarations and a blank line, the next declaration triggers `backend/line-limit` on physical line 30. Extract a private part or a field group to bring the file back within budget.

## Resolve local aliases

For example, put these settings in the API's `tsconfig.json`.

```json
{
  "compilerOptions": {
    "baseUrl": ".",
    "paths": { "@shared/*": ["src/shared/*"], "@orders/*": ["src/features/orders/*"] }
  }
}
```

From a Billing file, `import { total } from '@shared/money'` can resolve to `src/shared/money/index.ts`. Importing `@orders/operations/cancel/parts/refund` produces `backend/import`, even if the target is missing.

The analyzer reads direct `baseUrl` and `paths` settings only. Exact aliases take priority over single-wildcard patterns, then the longest matching prefix wins. Resolution uses the known source files, including `.ts` equivalents of `.js` imports. The analyzer does not follow inherited configurations or project references. Run the project's type checker separately for full module resolution.

## Implement an analyzer in the repository

Implement [`BackendAnalyzer<T>`](../packages/developer-engine/src/backend/analyzer.ts) with a language name, a `publicEntries` list and an `analyze(input, paths)` method. Register public filenames relative to each shared capability's root. The [TypeScript implementation](../packages/developer-engine/src/backend/typescript-analyzer.ts) registers `index` and its supported extensions, including `index.ts`, `index.js` and `index.mjs`. Inspect the supplied source against the known API-relative paths without importing or running project code.

Return the syntax tree, source location, syntax diagnostics, one span per meaningful line in source order and import references. Every import carries its specifier (`null` for a computed path), location, type-only flag and target. Use project-relative paths, one-based line and column numbers and half-open UTF-16 offsets `[start, end)` into the original source.

| Target       | What to report                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------ |
| `local`      | The single resolved source path.                                                                       |
| `external`   | A dependency outside the local module set, such as a library package.                                  |
| `unresolved` | The candidate paths for a missing module, or an empty list for a computed import with no known target. |
| `ambiguous`  | All plausible local paths when more than one matches.                                                  |

Pass normalized relative paths and source text to [`analyzeBackendSources`](../packages/developer-engine/src/backend/ownership.ts). This example uses the repository's developer engine.

```ts
import { analyzeBackendSources, typescriptAnalyzer } from '@srijika/developer-engine';

const analyzer = typescriptAnalyzer({
  baseUrl: '.',
  paths: { '@orders/*': ['src/features/orders/*'] },
});
const inputs = [
  {
    path: 'src/features/billing/total.ts',
    source: "import '@orders/operations/cancel/parts/refund';",
  },
];
const result = analyzeBackendSources(inputs, analyzer);
```

Here the referenced file is missing, so `result.unresolved` includes the import. Its candidate crosses an owner boundary, so `result.diagnostics` also reports `backend/import`. Inspect `result.files` for each handwritten file's owner and facts. The separate uncertainty list leaves the existing compiler and CLI result shapes unchanged.

The evaluator separates `.srijika/generated/` paths into `generated` before parsing. Files under `src/generated/` still count as handwritten. A comment or filename alone cannot exempt a file.
