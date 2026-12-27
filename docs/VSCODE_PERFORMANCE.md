# Inspect performance in VS Code

Use **Srijika: Inspect Performance** to review a saved trace in one trusted local folder. The command runs on demand. It does not start an application, send requests to a service, install packages or edit project files.

## Set up the command

1. Use a trusted installation of the Srijika CLI that supports `performance inspect --json`. In VS Code **User Settings**, set `srijika.performanceCli` to the absolute path of its executable or JavaScript entry point, such as `/opt/srijika/dist/cli.mjs`. On Windows, choose `cli.mjs` instead of a shell wrapper. JavaScript entry points use the editor host's Node runtime.
2. Open a local folder you trust. Save `srijika.trace.json` at its root. If you have a performance budget, save it beside the trace as `srijika.performance.json`.
3. Open the Command Palette and run **Srijika: Inspect Performance**. In a multi-root window, choose a folder. Only that folder's saved inputs are inspected.

**Output → Srijika Performance** shows the selected folder, target, sample count, median, 95th percentile and failures. Warm and cold measurements stay separate. The 95th percentile needs at least 20 samples in one group. Open **Problems** and filter by **Srijika Performance**. Press F8 or Shift+F8 to move between diagnostics. A finding without a usable source location points to the trace.

## Try a local example

In an empty folder, save this example as `cart.ts`.

```ts
export function cart() {
  return [];
}
```

Save the following synthetic measurements as `srijika.trace.json`.

```json
{
  "version": 1,
  "target": "typescript",
  "samples": [
    {
      "operation": "checkout",
      "phase": "warm",
      "durationMs": 37,
      "file": "cart.ts",
      "line": 2,
      "calls": [{ "kind": "query", "name": "stock", "startMs": 1, "durationMs": 28 }]
    }
  ]
}
```

Run the command. Expect a warm median of 37 ms and a `slow-query` warning at line 2 of `cart.ts`. Change the query duration to 8 ms and save. The old warning clears. Run the command again to see **No findings**. Removing the trace and running the command gives setup guidance.

To reproduce the inspection with the same CLI, run this in the selected folder.

```sh
srijika performance inspect srijika.trace.json --project . --json
```

## Scope and limits

- Workspace settings cannot choose the executable. Inspection requires a trusted local workspace and a machine-level user setting. The command runs without a shell.
- Each input must be a regular file of at most 2 MiB without symbolic or hard links. The CLI accepts version 1 traces with 1 to 5,000 samples and up to 128 calls per sample. Source locations use project-relative paths and one-based lines.
- The inspector allows 15 seconds and up to 4 MiB of output. It shows the first 12 measurement groups and up to 200 diagnostics. Use the CLI for the full report. An unsupported version, malformed output or failed process clears the previous results.
- The next inspection replaces the last selection. Editing a tracked source, trace or budget clears stale results without running the command again. If you edit or save a referenced source in the editor during inspection, the late report is discarded. Unrelated edits leave the report intact. Missing, linked or unsaved source files fall back to the trace.
