# Share a local inspection session

For a single question use `srijika context <selector> --compact-v2`. For
repeated questions, run the following command from a marked project. It
stays in the foreground. The first line reports readiness.

```sh
srijika live serve --project .
```

From a second terminal, use a resource name in a service or a file selector
in a React or browser project. Choose the same marked root on both sides.

```sh
srijika live read file:src/App.tsx --tokens 900 --limit 12
srijika live stop
```

For a mixed registry start a separate session inside the selected app.
A plain package without a project marker continues to use normal workspace
inspection. For non-default backend target selection use the ordinary
target-aware commands. Use [focused search](FOCUSED-SEARCH.md) when you
know the goal but have no selector yet.

## Clients and freshness

- In VS Code run **Srijika: Read Live Context**. Select the root and enter
  the selector. The result opens as an unsaved JSON document.
- In the MCP context profile pass `{"selector":"file:src/App.tsx","live":true}`
  to `srijika_context`. This read-only option uses Compact V2. To request
  source evidence use the regular layered context flow separately.
- The installed CLI uses a small client for live reads. The engine can also
  call `readLiveContext(root, { selector }, { required: true })` to require
  a running service. The CLI equivalent is `live read <selector> --require-live`.
  Without a listener normal reads fall back to a local
  inspection. An active service rejecting a request does not trigger a retry
  with weaker settings.
- Keep the full last page locally. Only send `--ack` or `ack` with the
  [acknowledgement of that exact page](CONTEXT.md#reuse-retained-pages-in-a-session).
  An unchanged reply includes its base hash. An edit returns a complete
  replacement. Use `--revision` to require the original revision instead.
  A stale revision requires a new read. No client shares another client's
  retained pages, receipts or provider history.

One session serves a single canonical project. It accepts up to 32 connections
and 32 pending requests. Requests queued together before sampling share one
inspection. Later requests sample the saved files again. The watcher warms
the cache for changes in up to 64 directories from the initial graph.
A dropped notification cannot make an old answer authoritative. The engine
checks current files, relationships and disclosure before returning a page.
See [incremental invalidation](INCREMENTAL-GRAPH.md) and the
[reproducible performance check](LIVE-BENCHMARK.md).

## Local boundaries and recovery

The session uses a local named pipe on Windows and a private temporary
socket directory on Unix. Clients need the same system account and private
cache directory. Keep the cache under your account, outside the project.
Do not share its temporary session file. The service opens no network port.
It accepts bounded queries and shutdown only. It does not evaluate project
scripts, perform edits or connect to a database.

Use Ctrl+C in the service terminal or `srijika live stop --project .`.
After an abnormal exit, an abandoned process lock can take a minute to
expire. Retry after the original process exits. If the marker changes,
stop and restart at the intended root. Use `srijika context <selector>
--compact-v2 --cache off` for an independent reference. Always run the
project's full verification before shipping a change.
