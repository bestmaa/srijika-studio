# Guard memory

Use `srijika guard remember` to keep a short, single-line project decision
across runs. Use `srijika guard memory` to inspect saved decisions and the
most recent verification record for that checkout.

```sh
srijika guard remember --project ./my-app --note "Keep shared UI behavior in connectors."
srijika guard memory --project ./my-app --json
```

Decisions are reminders for people working in the checkout. Guard accepts
short prose and checks for common credential, log, and code patterns. Keep
notes to project decisions and leave out source excerpts, credentials, and
command output. Repeating the same decision keeps one copy.

## Verification records

A record contains the checkout identity, project revision, policy identity,
architecture result, test result, test count, and verification scope. The
`guard verify` and `guard finish` commands check evidence against the current
project revision and resolved policy. A changed or removed policy, added
test, renamed file, deleted source file, or edited manifest or lockfile can
make a previous record stale. A stale record leaves saved decisions available.

Guard fingerprints file names and contents across the selected checkout,
including untracked inputs. It skips dependency and generated-output
directories such as `node_modules`, `dist`, and `coverage`, local Studio
state, logs, and conventional private inputs such as local dotenv files and
private keys. Verification covers the files in the fingerprint. Environment
variables, installed dependencies, and other excluded inputs can still affect
a project's checks. Unsafe paths, links outside excluded directories, and
inputs that change during a scan can prevent Guard from determining the
revision.

## Storage

The state directory is `$XDG_STATE_HOME/.srijika-guard-v1` when
`XDG_STATE_HOME` is set. Use an existing absolute directory outside the
checkout. If the variable is unset, Guard uses `.srijika-guard-v1` in the
user's home directory. Each checkout gets a distinct scope, including
when two checkouts have identical source contents.

On POSIX systems the Guard directories and files are owner-only. On Windows,
the storage inherits access permissions from the local state directory.
The records stay on disk as local reminders and evidence. Anyone who can
write the state or run checks as the same user can alter them. Guard writes
aggregate revision digests and result fields without copying source content,
credentials, or raw output into verification records.
