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

## Enable recording for one checkout

Run these commands at the project root, or pass the same `--project` to each.

```sh
srijika usage status --json
srijika usage enable
srijika context orders --compact-v2
srijika context --graph --no-record
srijika usage show --json
srijika usage disable
srijika usage clear
```

A fresh checkout starts with recording off. The local preference covers
successful `context` and `context --graph` responses for this exact root.
A selected child app has its own setting. Preview and file checks that do
not return a context page do not create a record. `--no-record` skips one
request. `--record` records once even when the default is on. These flags
cannot be combined. Other commands and external clients are unaffected.

Only local counters are added. No source, selectors, file paths or provider
messages are saved by automatic recording. There are no network requests.
The preference lives beside the history under a hashed name, outside the
checkout. Choose a state directory outside any Git checkout or registered
workspace, including when enabling recording for a nested application.
Disabling waits for pending writes. Queued events check permission again
before appending. The setting is scoped to this user and directory identity.
If state cannot
be read, no implicit recording occurs. Explicit actions report errors.
Disabling preserves history. Clearing history keeps the preference.
Use both commands to remove both. Actual token counters still require an
explicit provider integration or manual entry.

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
matching records without a reported cost and does not store the rates. Missing counts or missing
applicable rates leave cost unavailable. Use an explicit zero when you know
a category had no usage. Unpriced entries also leave aggregate cost
unavailable. Other totals sum the recorded values only.

For a lookup without measured counts the report treats the estimated tokens
as uncached input. A measured record uses the entered counters even if
`--bytes` is supplied. Each `usage record` adds an independent entry. Avoid
counting a lookup twice by collecting either its estimate or its measured
usage in the same comparison.

## Record usage from a provider response

Install `@srijika/cli` with the `usage-v1` capability in your Node project.
Importing the SDK is inert. Wrap the request in the process that receives the
final response. The CLI cannot observe another application's provider traffic.

This local fixture uses no network. Save it as `measure.mjs` and run
`node measure.mjs` from a project directory.

```js
import { createUsageRecorder, responseUsage } from '@srijika/cli/usage';

const recorder = createUsageRecorder({
  project: process.cwd(),
  provider: 'demo',
  model: 'standard',
  feature: 'orders',
  task: 'review',
  adapter: responseUsage,
});

const send = () =>
  Promise.resolve({
    id: 'receipt-0001',
    usage: {
      input_tokens: 100,
      input_tokens_details: { cached_tokens: 70 },
      output_tokens: 25,
      output_tokens_details: { reasoning_tokens: 9 },
    },
  });

const response = await recorder.run(send, () => console.warn('Usage unavailable'));
console.log(await recorder.record(response)); // duplicate
```

Run `srijika usage show --feature orders --json`. Expect one measured entry
with 30 uncached input tokens, 70 cached tokens and 25 output tokens. Nine of
those output tokens are reasoning tokens. The report counts them once.
For a real request, replace `send` with the function that returns the final
provider response. Failed requests propagate. A local recording failure calls
the supplied error handler. Keep the handler nonthrowing to preserve the
successful response. Recording never retries the request.

The built-in adapter accepts the shape above and the corresponding
`prompt_tokens`, `completion_tokens`, `prompt_tokens_details` and
`completion_tokens_details` keys. For streaming requests, pass the final
consolidated usage to `record` once. It returns `recorded`, `duplicate` or
`unavailable` and rejects malformed counters. Missing cache detail leaves
the split and rate-based cost unknown while preserving total input.

### Use a different provider

A custom adapter maps a final reply to counters. Return `null` when usage
is unavailable. Input includes the cached subset and output includes the
reasoning subset. Keep a stable response identifier across retries. Use
a dedicated provider label for each independent identifier namespace.

```ts
import type { UsageAdapter } from '@srijika/cli/usage';

type Reply = { key: string; read: number; generated: number; usd: number };
const adapter: UsageAdapter<Reply> = {
  measure: (reply) => ({
    requestId: reply.key,
    inputTokens: reply.read,
    cachedInputTokens: 0,
    outputTokens: reply.generated,
    reportedUSD: reply.usd,
  }),
};
```

Pass `adapter` to `createUsageRecorder`. The writer stores a digest of the
provider label and response ID. Repeated responses with identical counters
are counted once, including concurrent writes. Conflicting counters for one
ID raise an error. Use public labels only. Labels accept 1–64 letters,
digits, dots, hyphens and underscores, beginning with a letter or digit.

## Report a mixed workspace

From the parent of a [version 3 registry](MIXED_WORKSPACES.md) named
`apps`, collect application usage at each selected root.

```sh
srijika usage record --project apps/api --task review --input 30 --cached 70 --output 25 --reasoning 9 --provider demo --model standard --feature orders --cost-usd 0.003
srijika usage show --project apps --scope workspace --format html > usage.html
srijika usage show --project apps --scope workspace --app api --feature orders --json
```

The default scope remains the selected project. Workspace scope reads the
registry root (`@root`), declared applications and nested service members
such as `orders/api`. Filter with `--app`, `--feature`, `--provider`,
`--model` and `--task`. Filters combine. The report groups labeled records
and counts repeated provider responses once across matching roots, beginning
with the parent and then registry order. Manual entries have no response ID
and always count as separate measurements. Narrow a report with `--app`
if it would exceed 512 roots or 50,000 records.

Provider-reported USD takes precedence over rate estimates for that entry.
The report lists the reported and estimated portions separately. Use
`--cost-usd` only for a known amount, including zero for a free request.
Rates are shared by all entries in a report. Filter to a single model when
different models use different rates. The local HTML view displays up to
50 entries per breakdown. JSON includes all matching measurements.

## Inspect and remove records

```sh
srijika usage --json > usage-history.json
srijika usage clear
```

Older clients can reject histories containing the new optional fields.
Export history before switching back to an older CLI.

The local store uses `.srijika-usage-v1/<project-hash>.jsonl` under an
existing absolute `XDG_STATE_HOME` directory or your home directory. Records
contain a timestamp, a fixed task category, numeric counters, optional public
labels and an optional response digest. The project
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

The following previews use 17 synthetic records and example rates. The
measurements in these images illustrate the display only.

![Desktop workspace report with task totals and measured tokens](images/usage-desktop.png)

![Mobile summary with task breakdown](images/usage-mobile.png)
