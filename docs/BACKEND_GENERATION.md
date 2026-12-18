# Generate backend files from a reviewed plan

Use `srijika backend generate [directory]` to preview files derived from the [backend IR](BACKEND_IR.md) and [bindings](BACKEND_BINDINGS.md). Use [CLI 0.13.0](BACKEND_PATHS.md#install-the-candidate) for generation.

The default generator emits a TypeScript `StoredRow` interface and a `resource` constant per resource. Choose `--generator rust` for a [Rust service](BACKEND_RUST_SERVICE.md) or `--generator go` for a [Go service](BACKEND_GO_SERVICE.md). For PostgreSQL operations, see [`--generator go-postgres`](BACKEND_GO_OPERATIONS.md) and [`--generator rust-postgres`](BACKEND_RUST_OPERATIONS.md).

**Keep generated backend files server-side.** They can contain private field definitions. Use [backend export](BACKEND_PUBLIC_API.md) for a frontend client. Generation leaves database setup, migrations and server startup to separate commands.

For the Python generator in newer source builds, [run the direct Orders service](BACKEND_PYTHON_SERVICE.md) using `--generator python`.

## Preview and apply

Start in a [source checkout](DEVELOPMENT.md) with dependencies installed. Run these commands in one shell to create a disposable read-only Orders example.

```sh
pnpm cli:build
cli=packages/cli/dist/cli.mjs
work="$(mktemp -d)"
api="$work/api"
mkdir -p "$api/src/features/orders"
cat > "$api/src/features/orders/orders.resource.ts" <<'TS'
export default {
  id: 'orders',
  fields: { id: { type: 'uuid', primary: true }, note: { type: 'text' } },
  operations: { list: { policy: 'staff' } },
} as const;
TS
node "$cli" backend generate "$api" --dry-run --json > "$work/plan.json"
cat "$work/plan.json"
```

The default is a dry run. It reads declarations and compares proposed output with the existing manifest and files. The shell saves the report outside the API. Review `directory` and each path in `changes` before applying.

| Change      | Meaning                                                                                                                |
| ----------- | ---------------------------------------------------------------------------------------------------------------------- |
| `create`    | A new file will be written.                                                                                            |
| `update`    | A previously generated file will change.                                                                               |
| `unchanged` | The proposed content matches the current output.                                                                       |
| `remove`    | A previously managed file is obsolete and still matches its recorded hash.                                             |
| `conflict`  | Stop and inspect `reason`. A dry run with conflicts exits with status 1 and includes the conflicts in its JSON report. |

Apply the exact plan you reviewed. Use either `--dry-run` or `--apply <planId>` in one invocation.

```sh
plan="$(node -p 'require(process.argv[1]).planId' "$work/plan.json")"
node "$cli" backend generate "$api" --apply "$plan"
out="$api/.srijika/generated/backend/typescript"
cat "$out/orders.ts"
cat "$out/manifest.json"
node "$cli" backend generate "$api"
```

Apply returns the reviewed plan. The final preview should show unchanged output. Each manifest records its generator, binding target and revision. `files` lists output-relative paths, SHA-256 hashes and source identifiers. Look up `orders/field/id` in `locations` to find the original declaration. Keep the manifest alongside its files.

Use `--target typescript|rust|go|python` to select the **input bindings** for both preview and apply. The default generator still writes TypeScript when given `--target rust`. Use `--generator rust` to select Rust output and Rust bindings together. Switching the target for the same generator uses the same output directory. Review the resulting changes. The command leaves compilation and startup to you.

## Protect handwritten work

Keep business logic, policies and hooks in [their owning source directories](BACKEND_BINDINGS.md). Reserve `.srijika/generated/backend/<generator-id>/` for a single generator. Apply recomputes the plan and refuses a stale ID, local conflicts or untracked files in its output. Preserve any manual edits elsewhere, move intended changes to handwritten code or the generator, and restore the last verified output before replanning. Never edit manifest hashes to accept a conflict.

If a write fails during replacement, the writer attempts to restore the previous output. If the process was interrupted, confirm no writer is running and back up the entire generator directory and its siblings. Under `.srijika/generated/backend/`, `.<id>.pending/` holds staged files and `.<id>.previous/` holds the previous tree. If `<id>/` is missing, verify the previous tree before restoring it. If both exist, compare their files and manifests. Move any remaining interrupted trees aside and clear `.<id>.lock` only after recovery. Start with a fresh dry run.

## Write a Python metadata generator

In the same checkout, save this TypeScript example as `$work/fields.mts`. It uses the private workspace package `@srijika/developer-engine` to generate a Python module of field names. The read-only Orders model requires policies and transactions. Adding a custom action would require additional capabilities.

```ts
import {
  applyBackendGeneration,
  planBackendGeneration,
  type BackendGenerator,
} from '@srijika/developer-engine';

const generator: BackendGenerator = {
  id: 'python-fields',
  version: 1,
  capabilities: ['policies', 'transactions'],
  render(ir, bindings) {
    const target = JSON.stringify(bindings.target);
    return ir.resources.map(({ id, fields }) => {
      const names = Object.keys(fields).sort();
      return {
        path: id + '.py',
        content: `TARGET = ${target}\nFIELDS = ${JSON.stringify(names)}\n`,
        sources: [id, ...names.map((name) => id + '/field/' + name)],
      };
    });
  },
};
const [root, planId] = process.argv.slice(2);
if (!root) throw new Error('Supply an API directory.');
const plan = planId
  ? await applyBackendGeneration(root, planId, generator)
  : await planBackendGeneration(root, generator);
console.log(JSON.stringify(plan, null, 2));
```

Run the example from the repository root. The workspace TypeScript configuration resolves the package import. Inspect the plan as before.

```sh
pnpm dlx tsx@4.22.4 --tsconfig tsconfig.base.json "$work/fields.mts" "$api" > "$work/python.json"
cat "$work/python.json"
```

Apply the reviewed plan with the same generator. Python 3 can check the resulting module without writing bytecode to the output directory.

```sh
plan="$(node -p 'require(process.argv[1]).planId' "$work/python.json")"
pnpm dlx tsx@4.22.4 --tsconfig tsconfig.base.json "$work/fields.mts" "$api" "$plan"
python3 -B - "$api/.srijika/generated/backend/python-fields/orders.py" <<'PY'
import runpy, sys

module = runpy.run_path(sys.argv[1])
assert module["TARGET"] == "typescript"
assert module["FIELDS"] == ["id", "note"]
PY
```

Keep `render(ir, bindings)` deterministic and free of filesystem writes. Return content, relative paths and at least one valid source identifier from `backend ir --locations` per file. Pass a binding target after `generator` in both API calls to select another input language.

Choose a distinct generator ID for each output tree. Start with a lowercase letter and use up to 63 lowercase letters, digits or hyphens. Version 1 checks the generator's capabilities against `ir.requirements.capabilities` before rendering. Supported names are `policies`, `transactions`, `actions`, `record-locks` and `gateways`. These describe the models the generator can process. The host still supplies runtime behavior.

The writer reserves `manifest.json`. Return UTF-8 text without a byte order mark or NULs. Avoid absolute paths, traversal, case collisions and file/directory collisions. The limits are 2,048 output files, 1 MiB per file and 16 MiB total, plus 4 MiB for the manifest.

## Test ownership before shipping

Use a disposable copy for each test.

1. Apply a plan, plan again and compare every output file and the manifest byte for byte. Identical inputs should produce no changes.
2. Edit a handwritten action and add a field to its resource. Review and apply a new plan. Verify the field appears in the output and the action remains byte-for-byte as edited.
3. Remove a resource. Confirm only unchanged outputs previously owned by the generator qualify for removal.
4. Edit a generated file or add an untracked file. Confirm apply refuses to overwrite it. Change a declaration after preview and confirm the old plan ID fails.
5. Return `../outside.py` from a test generator or omit a required capability. Verify rejection before any write. Simulate a failed replacement and check that the prior output remains recoverable.

Run the [generation tests](../packages/developer-engine/test/backend-generation.test.ts), [write recovery tests](../packages/developer-engine/test/backend-generation-write.test.ts) and [CLI checks](../packages/cli/test/backend-generate.test.ts) from the checkout root.

```sh
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/backend-generation
pnpm --filter @srijika/cli exec vitest run --config vitest.config.ts test/backend-generate.test.ts
```
