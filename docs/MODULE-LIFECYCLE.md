# Inspect, remove or take ownership of a module

Use a development build with `srijika module --help`. The [SQLite quickstart](MODULE-COMMANDS.md) covers installation. Run the examples from an initialized project. In a workspace, add `--app api` on every command and run from the workspace root.

## Read an existing installation

```sh
srijika module status --json
srijika module impact remove settings --json
srijika module impact eject settings --json
```

Status reads the module lock and hashes local files without evaluating the project. An initialized API without a lock returns an empty inventory. Go, Rust and Python report installed operations. For native code, `enabled` describes membership in the installation. It cannot establish whether a host exposes a route.

- `modules` lists names, bundled versions, direct dependencies and direct consumers. An ejected module still participates in this graph.
- `files` reports relative paths with `unchanged`, `edited` or `missing` compared with the recorded baseline. Changes in ejected source are expected. Source and credential values stay out of the report.
- `retained` lists removed modules whose resource declarations were kept. A reviewed reinstall reuses those declarations.
- A different runtime, malformed lock, unrecognized ownership, unexpected version or unsafe path stops inspection. Restore the matching files and lock from version control and retry with the matching CLI. Never change a digest to force a deletion.

An impact report lists exclusive files, shared paths, resources, registration, local edits, consumers, blockers and manual steps. A blocked report exits nonzero. It never contains a plan ID. Read the report before planning a change.

## Choose the smallest change

| Goal                                  | Command                         | What stays                                                                 |
| ------------------------------------- | ------------------------------- | -------------------------------------------------------------------------- |
| Temporarily pause managed handlers    | [disable](MODULE-ACTIVATION.md) | Source, pages, resources, schema and records                               |
| Detach a bundled module               | remove                          | Shared files, prerequisites, resource declarations, migrations and records |
| Edit the running module independently | eject                           | Runtime registration, module source, pages and recorded provenance         |

For TypeScript, removal and ejection support a generated server or the unmodified built-in administration starter. A custom TypeScript server or a missing file needs manual review. See the [native lifecycle matrix](MODULE-NATIVE-LIFECYCLE.md) for Go, Rust and Python. Identity, roles and audit are protected. A disabled module must be enabled before ejection. Remove consumers before their prerequisites, including consumers that are currently disabled.

## Remove and reinstall

Stop the service and concurrent writers. Commit your work. Inspect the impact first. The following preview prints a plan for the current checkout.

```sh
srijika module remove settings --json
srijika module remove settings --plan-id REMOVE_ID --json
srijika module status --json
```

Replace `REMOVE_ID` with the reviewed `planId`. The write rechecks the lock, source hashes and current project inputs. A reviewed removal detaches the dispatcher and deletes only matching bundled implementation files and tracked dashboard pages. An edited implementation or page blocks removal. Check external clients, navigation, custom loaders and workers separately. Rebuild and restart the service and any affected dashboards.

To restore the feature, preview `srijika module install settings --json` and approve the new plan. Include the original `--ui` selection to restore an optional page. Running removal again without reinstalling reports that the module is absent. Data cleanup is always a separate schema and migration review.

## Transfer ownership

```sh
srijika module eject settings --json
srijika module eject settings --plan-id EJECT_ID --json
```

Ejection changes the lock only. It retains the bundled module identity, version and original hashes, keeps local edits and preserves source notices. Keep applicable licenses with the project. Future managed installs skip the ejected module. The project must keep its entry point and dependencies available. Direct reinstall, managed route changes and another ejection are blocked. To return to managed ownership, compare the project changes with the original baseline in a branch, restore the matching pre-ejection source and lock together, and review a fresh installation. There is no automatic reattachment.

## Compatibility and recovery

The first lifecycle mutation writes a version 2 lock. Current builds still read version 1 from CLI 0.22. Older installers reject version 2, protecting disabled routes and ownership. Keep the same compatible build across development and continuous integration.

The local removal scan covers project JavaScript and TypeScript, common static imports, local TypeScript aliases and tracked pages. Computed imports, absolute path mappings and inherited configurations can block removal. Build output and dependency directories are excluded. Limits are 5,000 candidate files, 1 MiB per file and 32 MiB total. A local scan cannot prove that remote callers have stopped using an endpoint.

On a stale plan, review a new preview. A failed write tries to restore earlier files in reverse order. If another writer recreated a path, recovery preserves the replacement and the original backup. Stop writers and compare the reported files, adjacent `.bak` copies and your last commit. Restore one consistent revision of the lock, dispatcher, source and pages, then run status and application tests. Keep backups until verification succeeds.
