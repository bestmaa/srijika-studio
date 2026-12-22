# Review the project before an edit

Run these commands from the workspace, standalone service, React or browser root.

```sh
srijika summary refresh
srijika summary check --json
srijika summary refresh --watch
```

Use `--project <directory>` to select a different root. Refresh writes only
the owned `.srijika/summary/` directory. Check reads it without changing it
and returns exit status 1 when stale or missing. Watch polls the project
revision every 1.5 seconds and refreshes after a change. Stop with Ctrl+C.
Use a single writer and restart watch after fixing a source error.

1. Read `project-summary.md` for counts, owners and recent changes.
   Record design decisions yourself in `.srijika/decisions.md`. This file
   stays outside the generated tree.
2. Pick an owner from `features.json`. Look up IDs in `ownership.json`.
   Consult `contracts.json` before editing a field, operation or policy.
3. Use `srijika context <id> --compact --tokens 500` for a short trace.
   `test-map.json` shows direct test dependencies. Inspect indirect callers
   before selecting tests.
4. Read `changes.json` for added, changed and removed IDs compared with the
   previous distinct refresh. The first refresh lists every ID as new.
   Fingerprints include source for script files so equal-length edits count.
   Refreshing the same revision keeps the last comparison.
5. Expand `architecture.md` or `graph.json` when a trace is incomplete.
   These describe observed and declared connections at the same revision.
   Review project-relative names and routes before sharing an export.

## Recover an interrupted refresh

Generation verifies the manifest, stages the whole tree, checks the source
revision again and swaps directories. An altered, extra or removed generated
file blocks replacement. Save your edits and move the entire summary folder
aside before regenerating. This resets the comparison baseline.

If interrupted, first confirm no refresh process is running. Preserve any
`.summary.previous`, `.summary.pending` and `.summary.lock` entries by moving
them outside `.srijika`. If the current folder is missing, restore the
previous complete folder as `summary` and run check before refreshing.
The output limit is 16 MiB. Select a smaller project if a graph exceeds it.
