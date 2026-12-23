# Find an application in an existing repository

Starting with 0.16.0, run discovery from the directory that contains your
applications. The command only reads local metadata. It leaves the directory
and its configuration unchanged.

```sh
srijika workspace discover .
srijika workspace discover . --json
```

For example, a repository with one API marker and two independent React
project markers might list these roots.

```text
admin · react · apps/admin
api · api · apps/api
operations · react · apps/operations
```

## Select a project

Choose one result before asking for [context](CONTEXT.md). These two commands
inspect the same project and resolve file selectors from `apps/admin`.

```sh
srijika context file:src/Orders.tsx --project . --app admin
srijika context file:src/Orders.tsx --project apps/admin
```

To get the complete graph of that app, use
`srijika context --graph --project . --app admin`. Its graph covers the selected
app only. From an unmarked parent, an omitted choice reports the available
roots, even when the scan found just one. If two directories are called
`admin`, use an exact relative root such as `--app ./north/admin`. An arbitrary
path or a traversal like `--app ../admin` cannot select another project.

## Understand the result

JSON contains `source`, an `apps` list with `id`, `kind` and `root`, and
`guidance`. An empty list returns exit code 1. A missing directory, unsafe path,
invalid manifest or exceeded scan limit also fails. Select a narrower root
and retry. Discovery identifies markers. Run the appropriate project or
[workspace check](STRICT-WORKSPACES.md) to validate the source.

| Source      | How to use it                                                                                                                                                          |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `project`   | The selected directory is a marked project. Run context there.                                                                                                         |
| `scan`      | Choose an independent app by directory name or relative root. For a nested workspace, rerun discovery with that directory as the root.                                 |
| `workspace` | A version 1 `srijika.workspace.json` supplies the project IDs, paths and Vite or Next.js kinds. Use a declared ID with `--app`.                                        |
| `service`   | A version 2 manifest defines one graph for the API and its dashboards. Use the workspace root and a selector such as `file:apps/admin/app/layout.tsx` without `--app`. |

The manifest takes precedence over directory scanning. In an unmarked tree,
the scan stops below each marked root. It recognizes `srijika.config.json`
for React, `srijika.browser.json` for browser projects and the API markers
`srijika.database.json`, `srijika.backend.json`, `srijika.bindings.json`,
`srijika.rust.json`, `srijika.go.json` and `srijika.python.json`. A directory
name, `package.json` or a `src` folder alone cannot establish a project kind.

Discovery skips dependency and build directories such as `node_modules`,
`.git`, `.next`, `dist` and `target`. It never follows symbolic links. The scan
allows 12 levels below the starting directory, 8,192 directories, 65,536
entries and 128 apps. Crossing a limit fails the scan without returning a
partial list.

## Connect over MCP

At an unmarked parent, the `context` and `discover` profiles offer the
read-only `srijika_workspace_discover` tool. Call it with `{}`. It accepts no
path or project override. Use the returned relative root to reconnect from
the same working directory, then use `srijika_context`.

```sh
srijika-mcp --profile context --project .
srijika-mcp --profile context --project apps/admin
```

For a declared service workspace keep the connection at the workspace root.
If no apps appear, check the working directory and confirm that the chosen
project has a supported marker.
