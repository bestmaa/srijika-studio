# Trace a Rust function to a browser test

Use this opt-in profile in a project with [context queries](CONTEXT.md). Keep the crate, generated files and their browser consumers under the same selected project root. Run `srijika workspace discover . --cargo --json` to inspect the [crate IDs and source revisions](CARGO-TARGETS.md). Review incomplete mappings before following a path.

## One binding

Suppose `src/lib.rs` declares `#[wasm_bindgen(js_name = add)] pub fn sum(value: i32) -> i32 { value + 1 }`. Build the package with your own reviewed process. Have that process write `srijika.web-bindings.json` in the project root, replacing the three placeholders with lowercase SHA-256 values. Use the **crate revision** from the same inputs used to generate the artifacts. Use the exact saved bytes for each output hash.

```json
{
  "version": 1,
  "bindings": [
    {
      "crate": "Cargo.toml",
      "target": "src/lib.rs",
      "revision": "<crate revision>",
      "module": "pkg/math.js",
      "declarations": "pkg/math.d.ts",
      "sha256": { "module": "<module digest>", "declarations": "<types digest>" },
      "exports": [{ "rust": "sum", "js": "add" }]
    }
  ]
}
```

Optionally add a relative `wasm` path and its `sha256.wasm`. The reader verifies the bytes without instantiating the binary. Keep the manifest and artifacts together. Rebuild them from a clean checkout when stale. Changing the digest until a stale artifact passes would discard the evidence of origin.

```ts
// src/wrapper.ts
import { add as bump } from '../pkg/math.js';
export const total = (value: number) => bump(value);
```

A named re-export in `src/index.ts` can expose `total as sumPrice`. An exported `order()` in `src/controller.ts` imports and calls that function. A test in `tests/order.test.ts` imports `order`.

```sh
srijika context 'rust/src/lib.rs#sum' --depth 8 --json
srijika task 'rust/src/lib.rs#sum' --json
```

Expect a caller edge to `web/pkg/math.js#add`, a declaration edge to `web/pkg/math.d.ts#add`, then the wrapper, public alias, controller and test. Each hop carries a source location. Save the graph revision with a result and repeat the query after changes. The same edges feed downstream impact queries. A private helper may contribute an additional hop. Host applications can import `readWebBindings` from `@srijika/mcp-server` to inspect verified mappings and unknowns separately.

## Limits and measurement

Version 1 handles named ESM function and variable exports, relative imports, common aliases, static helpers and named re-exports. It does not execute the module, load project plugins, resolve package aliases, verify binary semantics or derive arbitrary control flow. Inspect dynamic imports, wildcards, nonlocal packages, property mutation and runtime dispatch manually. An incomplete mapping is a reason to check all consumers. Missing, renamed and stale artifacts invalidate the manifest together. Review the Cargo report if the original Rust export was removed.

The manifest accepts up to 32 rows and 1,024 total export links. Each generated text file is limited to 2 MiB, each binary to 32 MiB and all artifacts together to 48 MiB. The consumer scan covers at most 2,048 scripts and 16 MiB. Nested disclosure rules apply. No cache or generated file is required for the binding scan itself.

Run `SRIJIKA_WEB_TRACE=1 pnpm exec vitest run tests/unit/web-bindings.unit.test.ts`. A local Node 22 sample indexed the small fixture in 78.94 ms. One downstream lookup took 0.27 ms and returned 3,650 bytes. All six expected consumer files were present, with zero extra files. A shadowed name and an unrelated export stayed out. These timings describe one local run.
