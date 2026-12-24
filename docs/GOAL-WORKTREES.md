# Isolate changes in a Git worktree

Use a trusted local repository and run the commands from its primary checkout. Both clean and dirty primary checkouts are supported. A new worktree starts at an exact local commit. It does not inherit staged edits, untracked files or build products from the original checkout. The primary branch and index stay in place.

## Review an isolated checkout

Start an active goal and [acquire a write claim](EDIT-CLAIMS.md). Copy the goal's current source revision into `REV`, the returned claim ID into `ID` and the intended full commit ID into `COMMIT`. The revision ties the task to the current source snapshot. The commit chooses the files to check out and can be an earlier revision.

```sh
srijika goals status
srijika claims acquire catalog --owner sam --base "$REV" --path src/catalog.ts
srijika worktrees create catalog --owner sam --claim "$ID" --revision "$REV" --commit "$COMMIT"
```

Review the commit, original HEAD, dirty flag, file count and storage estimate. Repeat the same command with the returned `review` value.

```sh
srijika worktrees create catalog --owner sam --claim "$ID" --revision "$REV" --commit "$COMMIT" --approve "$REVIEW"
srijika worktrees status "$ID"
```

The session ID equals the original claim ID. Keep it for recovery. Each claim creates at most one managed worktree. A changed review, stale goal, expired claim or insufficient storage prevents startup. The linked checkout has a detached HEAD and a separate Git index. Its `cwd` and `env` are local paths, so avoid posting them in public logs.

Run the task in the returned `cwd`. Merge the returned environment values into the worker process's environment. They provide separate cache, temporary and Cargo target paths. Keep generated outputs relative to that checkout or in the session's scratch directory. Programs that ignore these paths or write to absolute locations need separate configuration. An edit claim is advisory and the worktree does not sandbox programs. The Git object store remains shared. Use it for read-only inputs and avoid changing shared branches, configuration or tags during parallel work.

## Finish without losing edits

Stop the worker and inspect its changes. Preserve wanted work in a branch or transfer it deliberately before cleanup. A reviewed removal is available only for an unchanged checkout at the original detached commit after release or expiry of its claim.

```sh
srijika claims release "$ID" --owner sam
srijika worktrees remove "$ID"
srijika worktrees remove "$ID" --approve "$REVIEW"
```

Use the new approval digest for each operation. Removal checks Git registration, the link in both directions, directory identity, commit, Git status and the actual file bytes against the commit. Additional files, ignored outputs, empty directories, modified contents, local commits, a checked-out branch or another owner can prevent removal. The command never uses forced removal.

To retain a dirty checkout, release the claim and preview `srijika worktrees detach "$ID"`. Repeat with `--approve "$REVIEW"`. Detachment ends local session management and preserves the Git worktree and its files. It does not move changes to the original checkout. Use ordinary Git tools to manage the retained worktree afterwards.

## Recovery and storage

Local state lives outside the checkout in `.srijika-artifacts-v1/<project-hash>` beneath an existing absolute `XDG_STATE_HOME` or your home directory. Each session has a private receipt, a `tree-<id>` directory and a separate `scratch-<id>` directory. New Windows sessions keep the first 32 hexadecimal characters in the tree directory name to fit Git administration paths. The receipt keeps the full claim ID and records the path format. Earlier receipts still use the full directory name. Use the returned path and full ID for all operations. If the local state path is unusually long, choose a shorter private directory before creating sessions. Managed checkout outputs are excluded from [artifact cleanup previews](ARTIFACTS.md). Scratch contents remain available for manual review after removal. Avoid placing irreplaceable inputs there.

If creation or removal is interrupted, stop all workers and run `srijika worktrees status "$ID"`. After a crash, confirm no process holds a session lease before clearing a leftover lease directory. Inspect the Git worktree list separately if a path is missing.

- For an interrupted operation, preview `srijika worktrees reconcile "$ID"` and repeat with its approval digest. A verified, clean checkout can return to the ready state. A missing path with no Git registration can be recorded as removed.
- Preserve dirty or partially written contents. Use reviewed detachment for a checkout you intend to maintain manually. A changed directory identity, invalid private receipt or broken reciprocal link requires local inspection. Avoid pruning registrations or overwriting the original directory during recovery.

## Supported repositories

Use an ordinary primary Git checkout with an existing HEAD, a local `.git` directory and a complete local object store. Supply a full lowercase 40- or 64-character commit ID. Git runs without global or system configuration, hooks, lazy fetch or submodule recursion. Local filters, partial clones, sparse or custom worktree settings and commits containing symlinks or submodules are unsupported. Use simple, distinct paths and regular files that check out byte for byte. A checkout is limited to 8,192 files, 8 MiB per file, 128 MiB of tracked contents and 24 path components. Each Git command has a 60-second timeout and 2 MiB output bound.

## Reproduce the measurement

```sh
SRIJIKA_WORKTREE_BENCHMARK=1 pnpm exec vitest run tests/unit/goal-worktrees.unit.test.ts
```

The test creates disposable local repositories with two commits and a shared 1 MiB text input. It checks the original HEAD, branch, raw index and fixture contents before and after. The dirty case includes different staged and working copies, an untracked note and an ignored binary file.

On Linux under WSL with Node 24.19.0 and Git 2.53.0, preview plus first checkout creation took **224.79 ms** from the clean repository and **211.47 ms** from the dirty one. Each new checkout used 1,060,864 bytes of regular-file allocation plus 24,576 bytes in the worktree's Git administration directory. Both pointed to the original Git object directory, which occupied 36,864 bytes in the clean fixture and 40,960 in the dirty one. These measurements exclude directory overhead, private session receipts and later build caches. They are single fixture samples.
