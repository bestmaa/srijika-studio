# Refresh a saved source graph

Keep the process open and call `loadProjectImpact` again on a save or a new
query. Both `loadProjectImpact` and `loadBackendImpact` reuse resolved script
connections in their default memory mode. The callback below reports the work
for each read separately from the graph.

```ts
import { loadProjectImpact } from '@srijika/developer-engine';

async function refresh(root: string) {
  const { graph } = await loadProjectImpact(root, undefined, {
    onStats: ({ incremental }) => console.log(incremental),
  });
  return graph;
}

const before = await refresh('./shop');
const after = await refresh('./shop');
```

Every scan enumerates the current inputs, reads saved content and checks hashes.
A matching timestamp alone never qualifies a file for reuse. The source graph
uses the canonical project root, relative file paths, target, app layout,
project and alias settings, available client operations and applicable project
and app disclosure policies. Nested rules are applied again when reading
context. A raw impact graph is internal project data. Use the context API to
return a filtered page and its revision.

## Read the counters

For example, a cart imports totals, totals imports fees and a fourth file
is independent. Editing fees rebuilds three entries. A cycle between fees
and totals still visits each file once.

```json
{
  "reason": "incremental",
  "changed": 1,
  "invalidated": 3,
  "rebuilt": 3,
  "reused": 1
}
```

- `changed` counts added, removed or edited source paths. Renaming counts twice.
- `invalidated` counts previous entries affected by the change. Newly added
  paths have no previous entry.
- `rebuilt` and `reused` count current files whose resolved connections were
  computed or recovered. A file can have no outgoing connections.
- `reason` is `initial` for a cold scan, `unchanged` for identical inputs or
  `incremental` for an edit. A `file-set`, `configuration` or `policy` change
  rebuilds all source connections. This protects missing and ambiguous imports
  when resolution candidates change.

Reverse dependencies include local imports and matching script routes.
Request matching runs across the complete current route set on every scan,
so a new conflict in an unrelated module also changes the result. Resource
contracts, declared connections, migration and native checks, browser
inspection, disclosure and final graph validation still run independently.
The counters describe only script connections. A graph can change even when
the counters say `unchanged`. Compare the returned revision when paging or
refreshing a view.

## Limits and recovery

The process retains up to four recent project roots. Each graph snapshot
allows 4,096 files, 16,384 references including request variants, and 8 MiB
of encoded paths and graph parts. At `capacity`, the scan finishes within
the normal project safety limits and skips snapshot publication. This also
applies if a byte limit is crossed after some valid hits. Oversized projects
that exceed the underlying scan limits still fail explicitly.

Cache entries contain derived connections in memory. Mutating a returned graph
cannot change the next result. Failed scans never publish partial entries.
Fix the reported input and retry. A revision mismatch requires a fresh first
page. To check a result independently, repeat the same request with
`cache: 'off'`. Use `cache: 'clear'` to evict the root and its local cache
before a clean read. This also clears stored context sessions for the root.

A new terminal process starts with empty memory. The [summary cache](GRAPH-REUSE.md)
has separate parser and compiler counters and an optional disk mode. The
resolved source graph never goes to disk.

## Check the behavior

Run the following command from the repository root to compare warm and clean
graphs after a cycle, an edit, a changed route, an added, removed or renamed
file, and changes to configuration and disclosure rules.

```sh
pnpm --filter @srijika/developer-engine exec vitest run --config vitest.config.ts test/incremental-graph.test.ts test/impact-cache.test.ts test/context-source.test.ts test/analysis-index.test.ts
```
