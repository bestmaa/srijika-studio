# Reuse graph summaries

For a long-running editor or inspection server, use the default memory mode.
For separate terminal invocations, opt into a local cache. Inspect the same
resource twice and compare the `parsed`, `reused` and `elapsedMs` fields on
standard error. Graph and context output stays on standard output.

```sh
srijika context orders --project ./shop --cache disk --stats
srijika context orders --project ./shop --cache disk --stats
srijika context orders --project ./shop --cache off --stats
srijika context orders --project ./shop --cache clear --stats
```

| Mode     | What happens                                                                                         |
| -------- | ---------------------------------------------------------------------------------------------------- |
| `memory` | Reuse summaries within the current process for up to four recent project roots. This is the default. |
| `disk`   | Read and refresh the private cache for this canonical project root. Independent of memory mode.      |
| `off`    | Run a clean inspection without reading or refreshing the cache. Use this to verify results.          |
| `clear`  | Remove this root's file and current process entries, then inspect without repopulating either.       |

## What the counters mean

Every inspection enumerates project files and checks their contents. A matching
source digest, project root, relative file, target, application layout and
relevant path configuration allow reuse of a JavaScript or TypeScript summary.
In memory mode, the [incremental graph](INCREMENTAL-GRAPH.md) also reuses
resolved connections when their inputs still match. Disk mode resolves imports
again against current files. Changes to declarations, connections or routes
are reflected in the rebuilt graph. Continuation requests still require the
original revision.

`parsed` counts fresh script summaries. `reused` counts those reconstructed
from matching facts. Request, route and client call expressions and escaped
imports are parsed again. Browser manifests, native language analysis, explicit
connections, migration checks and the global graph still run in full. A zero
count on both counters is possible for projects with no eligible scripts.
`elapsedMs` measures local impact inspection, including file reads and cache
updates. It excludes process startup, context formatting and network time.
A small project may be faster with the cache off.

## Concurrent local readers

Use `--cache disk --stats` in each process running under the same user
and cache home. A short per-project lock lets the first reader publish
eligible import spans. Waiting readers open the current summaries only
after acquiring the lock and compare each file with the current source.
Each process still resolves the graph, selection and disclosure separately.
No rendered response, session or permission grant is shared.

Disk statistics include `sharing.state` (`acquired`, `waited`, `recovered`,
`busy` or `unavailable`), `sharing.waitMs` and `sharing.bytes` (serialized
summary entries). Check `parsed` and `reused` for actual reuse. The cache
key covers source content, location, relevant settings, application layout
and disclosure revisions. Dependency targets are resolved again even on a
hit. Distinct checkouts have separate caches.

After about 1.5 seconds of contention the reader can continue without
publishing. The lock contains a process ID and random marker, never source data.
After one minute an empty lock or one whose local process has exited is
recoverable. An active writer retains the lock even on a long scan.
Use `--cache off` to avoid coordination entirely. To reproduce a four-process
cold start, run `pnpm test:inspection` at the repository root and compare
the four disk records with the uncached response.

## Storage and recovery

The disk cache lives in `.srijika-graph-cache` under an existing absolute
`XDG_CACHE_HOME`, or under the current user's home directory when unset.
The file name is a digest of the canonical project root. The private directory
uses owner-only permissions on Unix. Each file contains hashes and numeric
import spans. No source, import strings, URLs, credentials or project paths
are stored. The file is limited to 8 MiB and replaced through a temporary file.

`persistence` reports `saved`, `unchanged`, `cleared`, `unavailable` or
`disabled`. Missing or corrupt entries cause fresh parsing. An unsafe or
unwritable location disables persistence for that inspection. Clearing an
unsafe location fails explicitly. Check directory ownership and remove links
before retrying. Project source safety checks remain active on every read.
Edit planning and proposed changes use fresh inspections. Always run the
full project checks before release.

See [focused project context](CONTEXT.md) for selecting an owner and paging.

## Inspect an edit and its owners

In memory mode, a backend graph inspection also reports `analysis`. This
object counts compiler work separately from JavaScript graph summaries.
Each independent CLI invocation starts a new process. For a watch command
or editor, keep the same process alive and call `loadProjectImpact` again.
After changing a shared fee, inspect `affectedOwners` to see which features
and shared dependencies needed another ownership check.

```ts
import { loadProjectImpact } from '@srijika/developer-engine';

async function inspect(root: string) {
  const { graph } = await loadProjectImpact(root, undefined, {
    cache: 'memory',
    onStats: ({ analysis }) => console.log(analysis),
  });
  return graph.revision;
}

await inspect('./shop');
// Call inspect('./shop') again from the editor's save handler.
```

For example, suppose orders imports totals, totals imports fees, and stock
imports none of these. A change in `src/shared/fees/fee.ts` invalidates its
whole owner and all transitive importers. For two fee files, one totals file,
one orders file and one stock file, the expected counters are

```json
{
  "reason": "incremental",
  "analyzed": 4,
  "reused": 1,
  "affectedOwners": ["src/features/orders", "src/shared/fees", "src/shared/totals"]
}
```

The compiler reuses unchanged syntax trees, source locations and local
diagnostics. Shared cycles, resource declarations and relations, bindings,
and gateway checks still run for the entire project. References between
resources also invalidate the referring owner. The compiler handles cycles
by visiting each affected owner once. Removed owners remain visible in the
report for that edit.

| Reason          | Interpretation                                                                                       |
| --------------- | ---------------------------------------------------------------------------------------------------- |
| `initial`       | First analysis for this project in the current process.                                              |
| `unchanged`     | All local facts were reused.                                                                         |
| `incremental`   | Content changed. Owners and their importers were checked again.                                      |
| `file-set`      | Added, removed or renamed files can affect resolution anywhere.                                      |
| `configuration` | Resolution settings, backend configuration, project scope or an ambient declaration changed.         |
| `incomplete`    | Syntax errors, ambiguous or unresolved imports, or incomplete source coverage require a clean check. |
| `unsupported`   | Custom resolution callbacks, duplicate paths or native declarations require a clean check.           |
| `capacity`      | More than 2,048 sources or 2 MiB of source text bypasses syntax tree reuse.                          |

Compiler trees stay in process for at most two recent backend roots.
They are never written to disk. Use `cache: 'off'` for independent
verification and `cache: 'clear'` to evict a root. Direct compiler
integrations can pass a dedicated `new BackendAnalysisIndex()` to
`inspectBackend(root, 'typescript', index)` or
`compileBackend(sources, options, bindings, index)` and read `index.stats`.
Without the optional index both compiler calls use fresh analysis. Run the
language type checker and full test suite separately.
