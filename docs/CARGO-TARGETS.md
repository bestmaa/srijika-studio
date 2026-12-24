# Cargo targets in a workspace

Run `srijika workspace discover . --cargo` to list Cargo packages, target names, kinds, crate types, entry files and incomplete mappings. Add `--json` for the full Cargo report. Without `--cargo`, workspace discovery keeps the ordinary application list. A mixed registry can mark a Cargo directory as a package. The explicit Cargo scan covers the selected directory, including independent nested workspaces. Select a narrower root if needed.

```ts
import { discoverWorkspaceApps, discoverCargoTargets } from '@srijika/mcp-server';

const workspace = await discoverWorkspaceApps(root, { cargo: true });
const report = await discoverCargoTargets(root);
const web = report.crates.flatMap((crate) =>
  crate.targets.flatMap((target) => target.exports.filter((item) => item.web)),
);
```

## Static evidence

Discovery reads local TOML and Rust syntax. It does not require a compiler, language server, editor, dependency download or build. It never runs the metadata command, project tools, macros or build scripts.

- A crate ID is the project-relative path to its `Cargo.toml`. `workspace` names the owning workspace manifest or is null. Members can use literal directories, whole-segment wildcards and a final recursive wildcard. Discovery follows included local dependencies under the same workspace and respects exclusions. Excluded packages remain visible as independent scan results.
- Each dependency keeps its alias, package name, normal, build or development role, condition, feature requests and optional and default-feature flags. A resolved local `crate` points at its manifest. Registry and remote references have no local crate. Missing or mismatched local targets add an unknown. Workspace dependency paths resolve relative to the owning workspace.
- A library may produce several crate types, including `rlib` and `cdylib`. Explicit targets and conventional library, main, binary, example, test, benchmark and build entry files are indexed. `requiredFeatures` and `cfg` describe guards. This report lists candidates without selecting a compiler profile or evaluating conditional compilation. A dynamic library alone cannot establish browser use.
- Each target has its own module traversal. Public functions and named types or values carry a source file and one-based line. A recognized `wasm_bindgen` item sets `web`, and a supported `js_name` sets `exported` independently of the Rust name. For example, `#[wasm_bindgen(js_name = getPrice)] pub fn web_price() {}` maps `web_price` to `getPrice`. Private items and comments do not create public API edges.
- `inputs` includes the package and owning workspace manifests, package Rust sources and enclosing lockfiles, toolchain files and Cargo configuration. `crate.revision` hashes those local inputs and disclosure revisions. A change to a dependency requires following its reverse edges. `report.revision` also covers the wider scan and optional evidence. Neither revision alone identifies a compiled artifact.

## Missing edges and opt-in enrichment

Inspect `unknown` before pruning work. A `build-script`, `macro` or `generated-input` can hide declarations. A `missing-module` may require generated files or a path override. Inspect `missing-member`, `workspace-dependency` and `missing-path-dependency` against the selected root, package renames and local manifests. Public re-exports, conditional attributes, unusual bindings, syntax errors, repeated modules and unavailable service evidence require local review. Keep conservative coverage wherever a mapping is incomplete.

A trusted host may explicitly supply `discoverCargoTargets(root, { enrich })`. The callback receives `{ revision, targets }` plus an abort signal. Each target descriptor contains a crate ID, entry file and name. Use an already authorized local index, with executable hooks disabled. Return the exact revision and at most 1024 `exports` rows shaped as `{ crate, target, item }`, where target is the entry file and item contains `name`, `exported`, `web`, `file` and `line`. The engine accepts only known targets and in-crate Rust file locations. Additions carry `source: 'service'`. A stale, invalid, failed or late response leaves the static evidence intact with `service-unavailable`. The callback must yield and honor cancellation. The asynchronous deadline is two seconds.

## Limits and reproducibility

The scanner permits 128 manifests, 4096 selected files, 8192 directories, 65536 entries and 20 directory levels. Sources and TOML files are bounded at 256 KiB each, other metadata at 1 MiB, with 16 MiB total. It caps the report at 1024 targets, 4096 dependencies and 8192 static exports. Standard generated directories such as `target` are ignored. Unsupported manifests, unsafe paths, links and oversized inputs fail closed. Disclosure rules apply before publishing names or sending target descriptors to an optional callback.

Run `SRIJIKA_CARGO_BENCHMARK=1 pnpm exec vitest run --project unit tests/unit/cargo-targets.unit.test.ts`. The fixed fixture has a shared library, a host with two binaries and a test, a browser library and a nested helper library. Two renamed dependencies point to the shared library. The second scan changes one function body. A local Node 24 run measured the following.

| Scan                 | Time ms | Packages | Targets | Known local edges |
| -------------------- | ------: | -------: | ------: | ----------------: |
| First read           |    48.9 |        4 |       6 |                 2 |
| Shared crate changed |    47.7 |        4 |       6 |                 2 |

Both scans read the bounded inputs again. Only the shared crate's local revision changed. The test checks target and edge counts and stable revisions independently of wall time.
