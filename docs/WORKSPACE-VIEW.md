# Explore workspace relationships

Use a local browser to inspect the [version 3 registry](WORKSPACE-GRAPH.md).
Run `npm install --global @srijika/cli@0.21.0` or use the matching source build.
For an existing project, start with the [upgrade guide](https://srijika.com/docs/workspace-upgrade/).

```sh
srijika workspace view .
srijika workspace view ./shop --port 4180 --json
```

Open the exact loopback URL printed by one running command. The default
port is selected by the operating system. Keep the session URL private.
The page uses local assets and works offline without a desktop installation.
Press Ctrl+C to stop the server and close the tab to discard the rendered data.

## Follow an order note to its test

This example uses the four registrations from
[the example fixture](../tests/fixtures/explorer.ts). To repeat it on a checkout,
run the following from the repository root with workspace dependencies
installed. The example test creates a new temporary directory. Replace
`<example-directory>` with the printed path. You can remove the temporary
directory after stopping the server.

```sh
pnpm cli:build
SRIJIKA_EXPLORER_EXAMPLE=1 pnpm exec vitest run tests/unit/explorer-browser.unit.test.ts
node packages/cli/dist/cli.mjs workspace view "<example-directory>"
```

1. Press `/`, enter `note`, then choose **Field**. Both orders and archive
   have a field with this name. Filter by **Orders**. Use the arrow keys
   and Enter to select the result. Escape clears search text.
2. Check the qualified ID, owner and relative source location above the map.
   **Uses** shows dependencies and **Used by** shows direct callers.
   Follow the resource, the list operation and the inventory database
   reference. Use the back arrow by the breadcrumb to return. A shared
   database reference alone cannot establish which rows an operation reads.

![Order field, its resource, database and direct callers](images/workspace-map.png)

3. Select **Tests** to trace the first visible test. The order note reaches
   the list operation, provider route, HTTP request, client package, store
   caller and `Orders.test.ts` in eight hops. The archive test belongs to a
   different provider. The shortest observed path is shown for the first test.
   Tab and Enter work on the connection cards and the results below.
4. Check **Unresolved** for workspace-wide uncertainty. Dashed lines flag
   relationships that need confirmation. Private sources may be withheld.
   When the warning asks for full verification, run the full project checks.

![The selected field reaches the store test via the client](images/workspace-tests.png)

## Check work in this checkout

Open [Activity](TASK_DASHBOARD_DATA.md) to check evidence, blockers and local
storage. Run `srijika workspace view . --no-activity` for the graph alone.

## Refresh and source navigation

Click **Refresh** after editing. Returning to a background tab marks the
view stale. A removed selection clears the details. A failed refresh clears
old data and disables source actions. There is no file watcher. To start
with a particular visible ID, append `?node=orders%3A%3Aorders%2Ffield%2Fnote`
to the printed URL. The view removes the query after reading it.

**Copy location** copies a relative path and line and column. If clipboard
access is unavailable, select the text directly. An embedding host can
provide a reviewed editor callback. The server resolves the selected ID
against the current revision and requires approval before opening the
source. The standalone command never runs a shell command from the page.

The server binds to 127.0.0.1. It checks the session path, host and request
origin and serves responses with caching disabled. Only use a trusted local
browser. The graph still contains visible filenames, labels and relationships.
Review project disclosure rules before sharing screenshots.

## Reproduce a large local trace

```sh
pnpm cli:build
pnpm exec playwright install chromium
SRIJIKA_EXPLORER_BENCHMARK=1 pnpm exec vitest run tests/unit/explorer-browser.unit.test.ts
```

A Linux run with Node 22 and headless Chromium used 1,237 visible rows.
The first visible heading arrived in 1,358 ms. Editing one consumer took
949 ms through refresh and changed one row. The initial JSON occupied
365,027 bytes and the update occupied 437 bytes. The browser reported
531,792 bytes of used JavaScript heap before navigation and 4,288,940
after refresh. These samples do not measure peak memory or server memory.

The graph is checked again in memory on refresh. The server keeps row
fingerprints for two revisions and sends changed rows or a fresh snapshot
on removal so a delta cannot expose a hidden ID. Responses are bounded at 8 MiB.
The browser updates reverse links and keeps unaffected filtered results
in place. The test checks the exact path, disambiguation, keyboard selection,
a disconnected test, failure recovery and desktop and narrow layouts.
The timings describe this synthetic workload and include local browser
and transport overhead.
