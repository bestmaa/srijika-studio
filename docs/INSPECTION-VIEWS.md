# Read-only inspection views

Use the [extension SDK](EXTENSION-SDK.md) with a trusted host and a browser or custom inspector. Two ESM entry points keep project access in the host. Both ship with TypeScript declarations. The default CLI needs no editor installation or running service.

- `@srijika/cli/extension-view-host` reads a version 3 workspace and handles reviewed navigation on Node.
- `@srijika/cli/extension-view` selects and presents small snapshots. The module works in a browser without Node, an editor package or a rendering framework.

## Select from the workspace

Choose a fixed, trusted root and authorize the project read in your host before loading the workspace graph. Use a fully qualified ID from that graph. In this example the app is `viewer` and it contains the [courtyard scene](SCENE-PROFILE.md).

```js
import { loadInspectionGraph } from '@srijika/cli/extension-view-host';
import { selectInspection } from '@srijika/cli/extension-view';

const graph = await loadInspectionGraph(root, { cache: 'off' });
const id = 'viewer::scene/courtyard/entity/gate';
const selection = selectInspection(graph, { id, limit: 12 });
```

The default disables the on-disk analysis cache. The only alternative is `cache: 'memory'`. Keep the graph in the host and send only the selected snapshot to the presentation layer. A snapshot contains one selected node, adjacent edges and nodes in both directions, asset IDs, owner metadata and optional diagnostics for the selected file. Known source spans include one-based line and column and optional zero-based UTF-16 offsets with an exclusive end. Ownership uses the declared scene owner, a recognized feature or shared directory, or the app ID.

Use `selectInspection(graph, query, diagnostics)` to include current, authorized diagnostic records. The host must first verify the originating result against its request and revision, check the file spans and apply disclosure policy to the messages. Never forward a provider's arbitrary output, source code, hidden graph entries or credentials to a view. Render labels and messages as text.

A selection includes at most 32 incident edges (default 16), 16 diagnostic records and 32 KiB of compact UTF-8 JSON. A `truncated` result needs a narrower selection. Follow a related node with `{ id: otherId, revision: selection.revision }` to remain on the same snapshot. Cycles do not expand recursively.

- `ready` identifies the selected record. Check `incomplete` for unknown or withheld links, partial analysis or missing endpoints. This flag prevents treating a partial view as complete verification.
- `stale` means the requested revision no longer matches. Refresh the graph, locate the current node and review any moved file.
- `unavailable` means there is no usable service, graph or visible selection. Pass `undefined` for an unavailable graph. Handle load failures without showing an old result as current.

## Minimal custom inspector

Use the same snapshot for a standard browser view and a custom panel. The adapter receives a detached, frozen copy, including nested source spans. This example binds ordinary DOM elements by ID.

```js
import { presentInspection } from '@srijika/cli/extension-view';

const panel = {
  show(view) {
    document.getElementById('title').textContent = view.selected?.label ?? view.status;
    document.getElementById('owner').textContent = view.selected?.owner ?? '';
    document.getElementById('assets').textContent = view.assets.join(', ');
    document.getElementById('warning').textContent = view.incomplete ? 'Partial graph' : '';
  },
};
const status = await presentInspection(selection, panel);
```

A missing or failed panel returns `unavailable`. The view receives no filesystem handle, editor handle or write method. Freezing data does not isolate executable code. Run only trusted display code in the host process and isolate other clients separately.

## Request source navigation

A view may send only `{ id, revision }` to a host-controlled channel. Keep the root, user confirmation and source-opening service in the host. Bind the service to the same trusted root. For example, adapt an existing editor's read-only preview operation.

```js
import { openInspectionSource } from '@srijika/cli/extension-view-host';

const status = await openInspectionSource(root, request, {
  approve: (node) => confirmReadOnlyPreview(node.location),
  open: (location) => editor.previewRelativeToRoot(location),
});
```

The host resolves the ID through the disclosure-filtered graph, asks for explicit approval and rechecks the graph and source after approval. Additional request fields, missing permission and unknown targets cannot open a file. The bridge checks containment, links, regular-file status, UTF-8 content up to 2 MiB and source coordinates. Outcomes are `opened`, `denied`, `stale` and `unavailable`. Never retry a failed handoff using a path supplied by the view. A host service must keep its own file access bound to the same root at open time. Editing, applying fixes and running commands require separate review outside this contract.

## Reproduce the checks

```sh
pnpm exec vitest run tests/unit/extension-view.unit.test.ts
pnpm cli:build
node --experimental-strip-types packages/cli/test/extension-view.mts
```

The browser check requires the local Chromium test runtime. It uses four synthetic browser apps with 512 entities and 256 meshes each. A standard DOM view and a custom inspector resolve the same source owner and asset. The unit tests also move an owner during review, reject the old selection and check the refreshed source location. Hidden paths, symlink replacement, attempts to inject paths and unavailable services are covered.

On Linux with Node 22.23.4 and Chromium 151.0.7922.34 the graph contained 3100 nodes and 6160 edges. The full graph serialized to 2,641,753 bytes. The selected snapshot was 2049 bytes and the browser module 5616 bytes. These are separate uncompressed sizes, excluding transport framing. The initial graph read took 355.86 ms, selection took 4.50 ms and the first useful view arrived after 368.94 ms total. Eleven selections from the loaded graph through the next browser animation frame took 16.81 ms median and 21.38 ms maximum. The first-use timing includes browser module loading and excludes fixture creation, host module import and browser startup.
