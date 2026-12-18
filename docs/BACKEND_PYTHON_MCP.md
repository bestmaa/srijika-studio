# Inspect a Python backend over MCP

Start the [project server](../packages/mcp-server/README.md) at the workspace root, or at a standalone API root. Use the project root that contains `srijika.workspace.json`, `srijika.backend.json`, `srijika.python.json` or the binding registry. Restart after adding the first marker. The server reads saved files. It does not import the Python package or run a worker.

## Compare two owners

Open [the sales example](../examples/python-gateway) as the project. Its shared Orders declaration has TypeScript and Python implementations. Specify the target on every request in this project. Call `srijika_backend_inspect` twice.

```json
{ "target": "typescript", "node": "orders/operation/summary", "view": "owner" }
```

```json
{ "target": "python", "node": "orders/operation/summary", "view": "owner" }
```

Read `structuredContent.result`. The Python owner points to `src/features/orders/operations/summary/summary.py`. Check the symbol span in `owner.location`. Lines and columns start at one. Offsets are zero-based UTF-16 positions with an exclusive end. The response includes a reason and a graph revision, without a copy of the handler.

## Find the worker and tests

Use the same inspection tool. Follow the dependency path to `gateway/sales` and the worker. Each edge describes why the files are connected.

```json
{ "target": "python", "node": "orders/operation/summary", "direction": "upstream", "limit": 10 }
```

Ask for affected tests after changing a field. Only tests detected in the selected project are listed. Inspection works without the generated service. To execute this test later, [generate the Python service](BACKEND_PYTHON_GATEWAYS.md) and add both the project root and `.srijika/generated/backend/python` to the Python import path. In a disposable copy, add this test at `tests/test_sales.py` to see a consumer through the worker.

```python
from worker import summarize

def test_sales():
    assert summarize({"morning": 2, "evening": 3})["gross"] == 5
```

```json
{ "target": "python", "node": "orders/field/morning", "view": "tests", "limit": 1, "bytes": 4096 }
```

Keep the returned `revision`. If `nextOffset` is a number, repeat the request with that value as `offset` and include the revision. Stop at `null`. On a stale revision, start again at offset zero. Inspection accepts 1 to 50 rows and 1,024 to 98,304 bytes per result. Increase the budget if one path does not fit. For more context use `srijika_context` with `selector` instead of `node` and a small depth. Review uncertain edges locally. Never pass credentials or absolute paths.

## Review a change

For the shared resource declaration call `srijika_backend_plan`. Set `revision` to the current 64-character digest. Replace placeholders before submitting.

```json
{
  "target": "python",
  "revision": "<revision>",
  "change": { "resource": "orders", "field": "morning", "flag": "filter", "enabled": true }
}
```

Review the proposed file, span, before and after text and affected test IDs. To apply, send the same arguments plus the returned `planId` to `srijika_backend_apply`. If the worker, binding, declaration or selection changes, refresh the graph and review a new plan. Run the project checks and tests afterward. This edit does not run migrations or overwrite Python handlers.

Architecture-only projects allow inspection and checks. Handwritten Python and native resource declarations must be edited locally. Use `srijika_project_checks` on an API-relative Python file, including the app prefix for a workspace. Use `srijika backend ir . --target python` to check the resulting contract from the API root.
