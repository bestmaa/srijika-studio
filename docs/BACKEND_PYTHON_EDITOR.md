# Diagnose and trace a Python backend in VS Code

Open the project folder with Srijika Language Support. Save the files you want to check. The built-in analyzer reads local Python source without importing the project, installing a web framework or starting a server.

## Choose the right folder

- In a plain Python folder, open a `.py` file. If there are no backend markers, Srijika uses the folder as an architecture-only Python project. You can explicitly mark a package by saving `{"version":1}` in `srijika.python.json` at its root. This also works for an existing framework project.
- In a generated workspace, open the workspace root to include clients and dashboards. The target comes from `srijika.backend.json` and the API location from `srijika.workspace.json`. Open only the API folder to limit the graph to that directory.
- In a multi-root window, open a file inside the project before launching **Srijika: Explore Backend Connections**. For a service with multiple targets in `srijika.bindings.json`, choose **python** when prompted.

## Split a long operation

In **Problems**, open the `backend/line-limit` diagnostic. It selects the first meaningful line over the limit. The budget applies to each file. Moving a long function into another function in the same file still counts toward the same 28 lines.

For example, keep the operation entry point in `src/features/orders/operations/quote/__init__.py`.

```python
from .parts.amount import price


def handle(quantity: int) -> int:
    return price(quantity)
```

Move the calculation into `src/features/orders/operations/quote/parts/amount.py`.

```python
def price(quantity: int) -> int:
    if quantity <= 0:
        raise ValueError("Expected a positive quantity")
    return 500 * quantity
```

Save both files. Editing invalidates the previous diagnostics. After saving, the editor checks the new sources and clears resolved findings. A `backend/import` diagnostic selects the private import. Keep `parts` local to its operation. If another feature needs the calculation, move it into [a shared capability](BACKEND_PYTHON_ARCHITECTURE.md). For `backend/bindings`, inspect the selected file path or symbol in the registry against the actual Python definition.

## Check annotations on save

Architecture checks work with the checker setting empty. For strict typing, [install a compatible checker](BACKEND_PYTHON_TYPES.md) on the machine hosting the extension. Open **User Settings** and search for `srijika.pythonChecker`. Supply an absolute path to the trusted executable or its JavaScript entry point, for example the installed `pyright/index.js`. For WSL use a Linux path inside that environment.

The extension reads the user setting in trusted workspaces only. A repository cannot choose the executable through its workspace settings. A missing checker produces a warning while ownership checks continue. Correct the path or clear the setting to remove the warning. A type error selects the failing token. For example, changing the return annotation on `price` to `str` makes the integer expression a type error. Restore `int` and save.

## Trace from a Python handler to a client

1. Open the [sales example](../examples/python-gateway) and select Python in **Srijika: Explore Backend Connections**. Search for `orders/operation/summary`. Choose **Open source** for the shared TypeScript resource declaration or **Open operation owner** for the bound Python function.
2. Choose **Switch direction** to inspect the upstream policy and `sales` gateway. Use **Inspect impact path** to jump to a source location. Search for `summarize` to open the worker definition.
3. In a disposable copy of the example, add `tests/test_sales.py` with the code below. Save, choose **Refresh after edits**, select the summary operation and open **Affected tests**. Select `test_sales` to jump to the test.
4. In a Python workspace with a storefront, select `orders/field/note`. Follow the downstream path through the list client to the frontend. **Filter by app** limits the visible results. Use [the equivalent CLI trace](BACKEND_PYTHON_IMPACT.md) to review unresolved dynamic connections and migrations.

```python
from worker import summarize


def test_sales() -> None:
    assert summarize({"morning": 3500, "evening": 6100}) == {"gross": 9600}
```

Discovery reads the test without running it. To execute the example, prepare its [worker dependencies](BACKEND_PYTHON_GATEWAYS.md) in the disposable copy.
