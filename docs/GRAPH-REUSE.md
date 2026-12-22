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
Import targets are resolved again against current files. Changes to declarations,
connections or routes are reflected in the rebuilt graph. Continuation requests
still require the original revision.

`parsed` counts fresh script summaries. `reused` counts those reconstructed
from matching facts. Request, route and client call expressions and escaped
imports are parsed again. Browser manifests, native language analysis, explicit
connections, migration checks and the global graph still run in full. A zero
count on both counters is possible for projects with no eligible scripts.
`elapsedMs` measures local impact inspection, including file reads and cache
updates. It excludes process startup, context formatting and network time.
A small project may be faster with the cache off.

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
