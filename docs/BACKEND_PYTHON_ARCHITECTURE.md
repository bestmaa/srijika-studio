# Check an existing Python backend

Use `srijika backend check ./service --architecture-only --target python` from a CLI build with the Python analyzer. The directory can contain a single module, a web service, a data pipeline or a worker. The check runs offline. It reads source text without invoking Python, importing app settings, installing libraries, opening ports or connecting to a database. Keep your interpreter, dependencies and test commands.

Specify `--target python` even when `pyproject.toml` is present. In a mixed workspace, [check each language separately](BACKEND_ARCHITECTURE_ONLY.md#check-a-mixed-workspace). The Python check creates no project files. Use `--json` for file paths, owners, public names, dependency targets and diagnostics. Exit status 1 means the check found a problem. Locations use one-based lines and columns and zero-based UTF-16 offsets `[start, end)`.

## Split a long function without changing its callers

The [default backend limit](BACKEND_ARCHITECTURE_ONLY.md#adjust-the-backend-line-limit) is 28 meaningful lines per file. The first excess line gets `backend/line-limit`. Blank lines and comment-only lines are free. Nonblank lines inside triple-quoted strings, including lines starting with `#`, count.

Suppose a long `quote` function validates quantity, computes the amount and sends a response. Keep the public name `quote` in Orders. Move the calculation and its checks into a private part of the Quote operation. Keep the transport code in your own entry point.

Try this from a repository checkout with the [development tools](DEVELOPMENT.md) installed. Run all commands in the same shell.

```sh
pnpm cli:build
cli="$PWD/packages/cli/dist/cli.mjs"
shop="$(mktemp -d)"
orders="$shop/src/features/orders"
quote="$orders/operations/quote"
mkdir -p "$quote/parts" "$shop/src/shared/money"

cat > "$shop/src/main.py" <<'PY'
from features.orders import quote as total

print(total(3))
PY

cat > "$orders/__init__.py" <<'PY'
from .operations.quote import handle as quote

__all__ = ["quote"]
PY

cat > "$quote/__init__.py" <<'PY'
from .parts.amount import price

def handle(quantity: int) -> int:
    return price(quantity)
PY

cat > "$quote/parts/amount.py" <<'PY'
from shared.money import cents

def price(quantity: int) -> int:
    if quantity <= 0:
        raise ValueError("Expected a positive quantity")
    return cents(5) * quantity
PY

cat > "$shop/src/shared/money/__init__.py" <<'PY'
def cents(units: int) -> int:
    return units * 100
PY

node "$cli" backend check "$shop" --target python --architecture-only --json
```

Expect five files, four local dependencies and no diagnostics. No application code runs. You can use the same `from features.orders import quote as total` in a route handler with any framework. Imports such as `from flask import Flask`, `import polars as pl` and `from celery import Celery` remain external when these names have no local source.

## Follow the owner

- The entry point can use a feature's `__init__.py`. A single-file feature or shared capability can also serve as its public entry. Use `as` for renamed imports and re-exports. Public names default to top-level declarations without a leading underscore. A literal `__all__` list or tuple specifies a narrower public API. Use explicit names to resolve `backend/python-export`.
- A sibling operation or another feature importing `features.orders.operations.quote.parts.amount` gets `backend/import`. Keep private helpers inside their operation. Move code shared by several operations into their feature. Move cross-feature logic to `shared/<name>/` and re-export the public API from `__init__.py`.
- Break a runtime import cycle by extracting the common code into one dependency. `backend/shared-cycle` identifies a cycle between shared capabilities. `backend/python-cycle` identifies a local module cycle. Direct `if TYPE_CHECKING:` imports from a recognized typing guard still respect ownership and do not add runtime cycles.

## Review computed imports

Ordinary imports, aliases and literal `importlib.import_module("shared.money")` or `__import__("shared.money")` calls resolve statically. For a relative literal use `import_module(".parts.amount", __package__)` inside the Quote package. A computed name gets `backend/python-edge` at the call. For example, add a loader to the same project.

```sh
cat > "$shop/src/loader.py" <<'PY'
from importlib import import_module as load

def get_converter():
    name = "shared.money"
    return load(name)
PY
```

Review each possible local module at line 5. Save the approved dependencies in `srijika.python.json` at the checked root and run the check again.

```sh
cat > "$shop/srijika.python.json" <<'JSON'
{
  "version": 1,
  "edges": [
    { "file": "src/loader.py", "line": 5, "targets": ["src/shared/money/__init__.py"] }
  ]
}
JSON

node "$cli" backend check "$shop" --target python --architecture-only
```

Use one uncertain call per line. Targets are exact paths to scanned files relative to the checked directory. Use `"targets": []` only after confirming the lookup is entirely external. Every declared local target goes through the same ownership checks. Missing files, duplicate declarations and entries left behind after a call moves fail the check. Review the list whenever the loader's behavior changes.

## Scope and limits

The analyzer scans UTF-8 `.py` files under the selected directory. It skips generated output under `.srijika`, normal build directories, `node_modules`, `.venv`, `venv`, `site-packages`, `__pycache__` and common tool caches. It does not follow symbolic links. The scan allows 2,048 files, 256 KiB per file and 16 MiB in total. Select a smaller package if you hit a limit.

Absolute imports resolve from the project root and `src/`. Relative imports resolve from the containing package. Parent directories can be namespace packages. Use a concrete module or `__init__.py` for each imported public entry. A missing local path produces `backend/unresolved`. Multiple matching paths produce `backend/ambiguous`. Keep one definition per module.

The check traces static code. Runtime path changes, reflection, custom import hooks and generated exports can hide dependencies. Prefer direct imports or reviewed loader calls at these boundaries. Add [strict type checking](BACKEND_PYTHON_TYPES.md) for provider signatures and optional values. Keep Python syntax and application tests in CI.
