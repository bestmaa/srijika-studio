# Inspect and edit a backend declaration

From the repository build the CLI with `pnpm cli:build`. Use the workspace root to include dashboard consumers or a standalone API root for a service-only project.

```sh
srijika backend inspect shop --search orders --limit 10
srijika backend impact shop --node orders/field/note --direction downstream --limit 10
srijika backend plan shop --resource orders --operation update --policy editor --enabled true
srijika backend plan shop --resource orders --field note --flag filter --enabled false
```

Inspection returns stable IDs, source positions and a graph revision. Use `--offset` with `--revision` to page through the same results. An impact response carries up to eight edges of one explanation per node, the full path length and the tests on that page. Request an upstream trace from an intermediate node to inspect a longer chain.

A plan returns the exact replaced fragment, proposed fragment, file, line, affected tests and a plan ID. Apply by repeating the same arguments with `backend apply` and adding `--plan-id <reviewed-id>`. An intervening source or graph change invalidates the plan. A declared field group is edited at its original source. Source, policy bindings and actions outside the selected declaration remain under project ownership. After an edit, review the migration plan and any published contract changes. Following a process crash during apply, verify the editor has exited before removing a stale `.srijika-backend-edit.lock` in the API directory.

## Editor and desktop Studio

Run **Srijika: Edit Backend Operation** in VS Code. Choose the resource and operation, enable or disable it, review the source fragment and apply. In desktop Studio open **Projects → Backend operations**. Choose a workspace, enter the resource and operation, select the checkbox, and preview the change. Studio calls the installed CLI on PATH and uses the same reviewed plan ID.

## MCP tools

Start the MCP server with `SRIJIKA_PROJECT_ROOT` set to the service workspace root or a standalone API directory. At startup it advertises backend tools for a root containing the workspace or database selection file. If you scaffold the backend while the server is running, restart it. Tools take their filesystem scope from the server configuration.

| Tool                      | Request                                                                       | Result                                                    |
| ------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------- |
| `srijika_backend_inspect` | Search string, or node ID and direction. Optional revision, limit and offset. | Node IDs, source locations, bounded paths and tests.      |
| `srijika_backend_plan`    | A resource name plus a field flag or named operation and its desired state.   | Edited span, plan ID, source revision and affected tests. |
| `srijika_backend_apply`   | The exact reviewed change and its plan ID.                                    | Relative path and whether the content changed.            |

Example change: `{"resource":"orders","operation":"create","enabled":true,"policy":"editor"}`. Read the payload from `structuredContent.result`. Inspection pages allow 1–50 entries. If a response exceeds 96 KiB, request a smaller page. Inspection and planning read declarations without evaluating project code.
