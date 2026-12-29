# Run a reviewed product goal

Choose a destination, inspect the proposed work and authorize the exact plan. The runner supports creation, static checks and a narrow compiler repair. It does not install dependencies, run project scripts, deploy services or contact a model.

## Start a game

Install `@srijika/cli@0.31.0`. Save this file as `game.json` outside the new directory.

```json
{
  "version": 1,
  "project": "new",
  "blueprint": "game",
  "mode": "balanced"
}
```

```sh
srijika work plan game.json --project harbor --json
```

Check `root`, the starter approval, `plan.tasks`, `plan.unresolved`, module pins and `policy`. The directory must be vacant. If the plan matches your intent, set `PLAN_ID` to the reviewed top-level `planId`.

```sh
srijika work run game.json --project harbor --apply "$PLAN_ID" --jobs 2 --json
srijika work status --project harbor --json
srijika game check --project harbor --json
```

The runner checks the starter in a temporary directory, moves it into place and verifies the result. Follow the generated README to play the game and the [level workflow](LEVEL-WORKFLOW.md) to add or undo a seeded batch. For a service project, choose `restaurant`, `commerce`, `crm` or `saas`. Choose `custom` for a standalone browser starter. See the [goal schema](PRODUCT-WORK.md) for requirements and dependencies.

## Work on saved files

If the game already exists, save a separate `follow-up.json`. Only request a repair when you intend to review its diff.

```json
{
  "version": 1,
  "project": "existing",
  "mode": "balanced",
  "changed": ["public/src/features/trail/session.js"],
  "requirements": [{ "id": "restore-import", "capability": "repair" }]
}
```

```sh
srijika work plan follow-up.json --project harbor --json
```

Read `repair.diff`, `repair.files` and the compiler findings. A safe repair currently restores a missing local JavaScript extension when exactly one target matches and the preview passes verification. If no safe fix exists, edit the file yourself and review a new plan. Use the new top-level plan ID.

```sh
srijika work run follow-up.json --project harbor --apply "$REVIEWED_ID" --json
```

The first inspection can narrow checks using changed paths. Ambiguity triggers a full inspection. Final verification covers the project. The proof lists selected tests separately from checks that ran. `testsExecuted: false` means you must run trusted test commands separately before delivery. A static failure returns a nonzero exit status with its proof. See [verification and repair](WORK-VERIFY.md).

## Scheduling and recovery

- Choose one to eight jobs. Independent reads can share a batch. A write runs alone. The runner uses a local destination lease and coordinates with repository file claims for repairs and generated destinations.
- A versioned handoff records an evidence digest, revision, elapsed milliseconds and counts. Private checkpoints contain no file contents. Keep `XDG_STATE_HOME` or the default home directory on the same machine under the same account, with task state outside the project.
- A paused run lists unresolved requirements and their dependants. Review the pending IDs, complete any manual work and plan an updated existing-project goal. An unknown capability cannot run arbitrary code.
- Press Ctrl+C or run `srijika work cancel --project harbor --apply "$PLAN_ID"`. An in-flight batch may finish before the stop takes effect. Status shows `active` and `stale`. Repeat the original approved run to resume a matching checkpoint. An unchanged completed plan reuses the recorded digests.
- If a process exits between committing a write and recording the result, inspect the destination. Preserve it, review the diff and plan a new goal for the existing project. No interruption authorizes replacing an existing directory.
- The revision covers nested source and asset folders. It skips dependency and Git directories, common environment files and local database files. The scan stops at 8,192 files, 16 MiB per file and 96 MiB total. Select a smaller project for larger installations. Rerun integration tests after changing dependencies or environment settings.

## What usage means

`contextTokens` estimates the serialized task descriptions for this invocation at one token per four UTF-8 bytes rounded up for each task. It excludes application source, command output and model traffic. Reused steps add zero. The three [work policies](WORK-POLICY.md) constrain operations and context. Hosts using the developer engine can also reserve project and task budgets, choose a provider and account for supported receipts. The local runner performs no billable model calls. These estimates cannot establish a reduction in provider fees.

See the [application and game rehearsal](PRODUCT-REHEARSAL.md) for real checks.
