# Coordinate parallel edits

An edit claim records who plans to read or change a path, declaration or generated output. It expires automatically. Architectural ownership still determines where code belongs and which dependencies are permitted. A claim cannot grant repository permissions, block an editor or override those rules.

## Acquire a scope

Use the project root containing the active goal. If needed, create a goal and copy its current source revision to `REV`. Replace the example paths with files from your project.

```sh
srijika goals create billing --title "Keep receipt totals stable" --criteria "Receipt tests pass"
srijika goals status
srijika goals start billing --revision "$REV"
srijika claims acquire billing --owner jules --base "$REV" --path kit/src/core.ts --ttl 900
srijika claims list
```

Use the source revision from the current checkout. Every acquisition checks that the goal exists, is active and was validated against that revision. Owner names are short local handles made from lowercase letters, digits, periods, underscores and hyphens. Begin with a letter or digit. Handles identify cooperative participants and do not authenticate them.

Choose one scope per claim. A write is the default. These examples show independent alternatives.

```sh
srijika claims acquire billing --owner jules --base "$REV" --path kit/src/core.ts --mode read
srijika claims acquire billing --owner jules --base "$REV" --path kit/index.ts --symbol quote
srijika claims acquire billing --owner jules --base "$REV" --output dist/receipts
```

- Two readers can share a scope. If either participant writes, overlapping scopes conflict, even for the same owner. Unrelated paths and different resolved declarations remain available.
- File claims cover every symbol in that file. Directory and output claims cover descendants, including files that do not exist yet. A generated output claim also conflicts with an ordinary claim for a file inside that output. Claim source and generated paths separately before starting a change that affects both.
- Symbol claims use the version 3 workspace index for TypeScript declarations and named re-exports. For example, a barrel exporting `total as quote` and the original `total` declaration share a scope. Ambiguous or unsupported symbols require a broader file claim.
- Paths are project-relative. Slashes, redundant separators and dot segments normalize before comparison. Path matching folds case and normalizes Unicode conservatively, even on a case-sensitive disk. Distinct names differing only by case may therefore conflict. Symbol names remain case-sensitive. Traversal, symlinks and hard-linked files are refused.
- Projects below the same repository use repository-relative scopes. Linked Git worktrees share a ledger after the local administrative links are verified in both directions. Without Git, enclosing workspace registries provide the shared root. Separate repositories remain independent. Use the same local state directory for every participant.

## Resolve a conflict

An acquisition conflict returns exit status 1 and JSON containing the requested path, overlap reason, current claim ID, owner and expiration time. Expiration uses Unix milliseconds. The default lifetime is 900 seconds and `--ttl` accepts 1 to 86,400. Wait for expiry, ask the holder to release the scope or agree on a narrower scope. Retry against a fresh source revision after changes. A stale claim still protects its scope until release or expiry.

To hand off work in the same checkout, make sure both goals are active at the same source revision. First inspect the proposed transfer, including the receiving goal and name.

```sh
srijika claims handoff "$ID" --owner jules --to river --goal service --base "$REV"
srijika claims handoff "$ID" --owner jules --to river --goal service --base "$REV" --approve "$REVIEW"
srijika claims release "$NEW_ID" --owner river
```

Use the exact `review` digest from the preview. The transfer publishes one checkpoint replacing the old claim ID with a new ID. It preserves the original expiry, scope and access mode. A stale review or competing transfer requires another inspection. For a different checkout, release the claim in the original checkout and acquire it at the destination. Release also works after local edits have made the base stale.

## Local state and recovery

Claims use the private `.srijika-claims-v1` directory under an existing absolute `XDG_STATE_HOME` or the home directory, outside the checkout. The ledger keeps bounded, ordered checkpoints separate from goal history. It has room for 128 concurrent claims, 4,000 checkpoints and 16 MiB of history per repository. A filesystem supporting hard links is required for atomic publication. The journal retains expired records for review even though `claims list` shows only live claims.

After interruption, run `srijika claims list` before retrying. An unpublished temporary file never replaces the current holder. A missing or corrupt checkpoint stops updates. Preserve a complete private backup for recovery. Respect local disclosure rules. Paths and goal names from another checkout are withheld and their freshness is unknown. No remote coordination or background renewal occurs.

## Reproduce the concurrency check

```sh
SRIJIKA_CLAIM_BENCHMARK=1 pnpm exec vitest run tests/unit/project-claims.unit.test.ts
```

On Linux under WSL with Node 24.19.0, nine pairs of concurrent acquisitions detected all **6 expected overlaps** with **0 false conflicts** in the three compatible pairs. Median wall time per concurrent pair was **60.40 ms** and the slowest pair took **173.58 ms**. The fixture includes case aliases, generated outputs, directory descendants, a re-export, shared readers and independent paths. Times include source checks, ledger reads and any publication retry. Additional cases exercise linked worktrees, stale goals, interrupted handoffs, expiry and changed disclosure rules.
