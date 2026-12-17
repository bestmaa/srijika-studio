# Check Python types and custom bindings

To check saved files in VS Code, follow the [Python editor walkthrough](BACKEND_PYTHON_EDITOR.md).

Start with [architecture checks](BACKEND_PYTHON_ARCHITECTURE.md) if you only need the 28-line rule, import boundaries and ownership. Add a separate type check before shipping a Python service. It checks standard annotations and structural interfaces without selecting a web framework.

## Check an example

Use a source checkout with [workspace dependencies](DEVELOPMENT.md) installed. The following commands use the development copy of Pyright 1.1.414. Run them from the repository root in Bash.

```sh
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
checker="$PWD/packages/developer-engine/node_modules/pyright/index.js"
node "$cli" backend check examples/python-types --architecture-only --target python
node "$cli" backend types examples/python-types --target python --checker "$checker" --json
```

On Windows, set `$checker = (Resolve-Path packages/developer-engine/node_modules/pyright/index.js).Path` in PowerShell and run `node packages/cli/dist/cli.mjs backend types examples/python-types --target python --checker "$checker" --json`.

The result lists two checked files and an empty `diagnostics` array. The [contracts](../examples/python-types/src/shared/contracts.py) use `TypedDict` for wire keys and `Protocol` for callable shapes. The [Orders feature](../examples/python-types/src/features/orders/shipping.py) assigns concrete functions to these interfaces. A function with a missing keyword parameter or a synchronous result where an awaitable is required fails at that assignment.

Try removing `zone=zone` from the call to `price` in a copy. The command exits with status 1 and reports the missing argument. Undo the edit and try calling `note.strip()` before checking for `None`. Diagnostics include the original file, one-based line and column and zero-based UTF-16 offsets with an exclusive end.

## Use the strict profile

Use a CLI build containing `backend types`. For your own project, install the checker in a trusted tools directory with its own package manifest and keep the lockfile. The installed checker and Node.js belong in your development or build environment.

```sh
npm install --save-dev --save-exact pyright@1.1.414
srijika backend types ./service --target python --checker "$PWD/node_modules/pyright/index.js"
```

The command stages Python source files, local stubs from `typings/` and generated modules from `.srijika/generated/backend/python/` in a temporary directory. The checker receives a fresh [strict configuration](https://github.com/microsoft/pyright/blob/main/docs/configuration.md) for Python 3.11 with the project, `src` and generated package roots on the search path. Project checker settings and application entry points are left alone. The check requires explicit return annotations, including `-> None`, and reports missing parameter types. Keep public contracts precise. Use `object` for unknown input and narrow it before use.

## Type an external package

For a carrier SDK without inline types, add `typings/carrier.pyi` under the service root. Describe the exact supported API.

```python
def label(grams: int) -> str: ...
```

A feature can then use the provider directly.

```python
from carrier import label

def shipping_label(grams: int) -> str:
    return label(grams)
```

For a package with submodules, use `typings/carrier/__init__.pyi` and matching files for its submodules. The checker accepts stub-only dependencies. Install the real package for deployment and run integration tests against the same version. An annotation cannot verify a remote response, enforce a permission or reject an out-of-range value. Validate incoming JSON and provider results before using them or writing records.

## Choose another checker

Pass the absolute path of a trusted executable or a JavaScript entry point. Srijika launches that program with `--project <temporary-config> --outputjson`. The checker works on a temporary copy and runs with your operating system permissions. Only run a checker you trust.

A compatible wrapper must read the project, check all included files and emit one [JSON report](https://github.com/microsoft/pyright/blob/main/docs/command-line.md) on standard output. Return status 0 for a clean result or 1 for type errors. Include `summary.filesAnalyzed`, `summary.errorCount` and `generalDiagnostics`. For each diagnostic provide the checked file, severity, message and zero-based start and end positions with `line` and `character`. Errors fail the command. An incomplete report, an invalid error location, an unexpected exit, output above 4 MiB or a check longer than 45 seconds also fails.

To repeat the regression checks from the source checkout, run both suites.

```sh
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/backend-python-types.test.ts
pnpm --filter @srijika/cli exec vitest run --config vitest.config.ts test/backend-python-types.test.ts
```
