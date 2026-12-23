# Measure local project usage

A context query keeps no usage history unless you request it. In a project
with an `orders` resource, try a focused lookup followed by the full graph.

```sh
srijika context orders --compact --tokens 1000 --record
srijika context --graph --record > graph.json
srijika usage
srijika usage --task context --json
srijika usage --format html > usage.html
```

Open the HTML file locally. The report has no scripts, external fonts or
network requests. It shows totals, activity by task, measured token categories
and the latest 50 records. Generate a new report after adding records.
Use `--json` for the complete history or `--task graph` to inspect one category.
When using `--project`, select the same project or service workspace root
for both collection and inspection.

## What the counters mean

- **Bytes** count the UTF-8 result before the terminal newline. Protocol
  framing, other instructions, tool definitions and responses from external
  services are outside this measurement. A successful `context --graph
--check` produces no payload and records nothing.
- **Estimated tokens** use `ceil(bytes / 3)` per record. Tokenizers vary.
  Count a full graph sent for comparison separately from focused pages used
  during regular work.
- **Elapsed time** measures the lookup and formatting in milliseconds,
  excluding process startup, printing and writing the history.
- **Source reuse** divides reused source summaries by the number parsed
  or reused. A disk cache can affect this value. Provider-cached tokens
  have a separate counter.

## Enter measured usage

Enter numeric counters explicitly when a service provides them. Only
`context`, `graph`, `implementation`, `review`, `tests` and `build` are accepted
as task names. Subtract cached input from total input before recording.

```sh
srijika usage record --task review --input 2000 --cached 1000 --output 500 --elapsed-ms 132
srijika usage show --task review --input-rate 1 --cached-rate 0.5 --output-rate 3
```

These example rates are USD per million tokens. One such review costs an
estimated $0.004 at those rates. A report applies the supplied rates to all
matching records without storing the rates. Missing counts or missing
applicable rates leave cost unavailable. Use an explicit zero when you know
a category had no usage. Unpriced entries also leave aggregate cost
unavailable. Other totals sum the recorded values only.

For a lookup without measured counts the report treats the estimated tokens
as uncached input. A measured record uses the entered counters even if
`--bytes` is supplied. Each `usage record` adds an independent entry. Avoid
counting a lookup twice by collecting either its estimate or its measured
usage in the same comparison.

## Inspect and remove records

```sh
srijika usage --json > usage-history.json
srijika usage clear
```

The local store uses `.srijika-usage-v1/<project-hash>.jsonl` under an
existing absolute `XDG_STATE_HOME` directory or your home directory. Records
contain a timestamp, a fixed task category and numeric counters. The project
path is hashed for the filename. Source text, paths, selectors, prompts
and credentials stay out of the records. Use a private state directory.
The history is limited to 2 MiB per project. Export and clear it before
collecting more data when full. Concurrent writers and clear operations
take turns using a temporary `<project-hash>.jsonl.lock` directory next to
the history. A busy writer retries briefly before returning an error.
If a command was interrupted, check that no writer is running before
removing the matching empty lock directory. Keep the history file intact.

`usage clear` only removes the selected project's stored history. Reports,
exports and separately configured graph caches remain on disk. Clear the
history before moving a project if you want to remove its old entries.

## Example report

The following previews use seven synthetic records and example rates. The
measurements in these images illustrate the display only.

![Desktop report with task totals, measured tokens and recent activity](images/usage-desktop.png)

![Mobile summary with task breakdown](images/usage-mobile.png)
