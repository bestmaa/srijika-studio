# Process a queued module change

[Pair the API checkout](MODULE-CONNECTIONS.md) with the `actions` scope.
Save changes in version control. Run `srijika module device sync --project shop`
and request a bundled module change against that revision. An offline queue
entry grants no local write access.

1. Run `srijika module process --project shop` to review the next request.
   Inspect the module, action, affected paths and migration flag. Use the
   corresponding local module dry run to inspect SQL or dependency details.
2. Review the summary in the browser. Approve the exact plan and revision
   or cancel the request. No process runs in the background.
3. Apply the reviewed ID with
   `srijika module process --project shop --plan-id PLAN_ID`. The connector
   verifies the current grant and approval, rechecks the revision and invokes
   the local planner again. Run normal checks and sync the new inventory.
   Handle migrations and restarts separately.

Only bundled install, enable, disable, remove and eject are supported.
A service cannot send files, paths, commands, scripts, SQL or arbitrary URLs.
The checkout and API are local selections. Installation of reviewed archives
remains a separate [local operation](LOCAL-MODULE-ARCHIVES.md).

## JSON messages

Use the [connection transport](MODULE-CONNECTIONS.md), with the same
authorization and `connectionId` on each POST.

- `next` returns `{"intent":null}` or an intent with exactly `id`,
  `organizationId`, `projectId`, `connectionId`, `name`, `action`, `revision`,
  `expiresAt` and `planId`. The plan ID starts as null. The source revision
  is the inventory's SHA-256 digest of bounded code, migration and project
  configuration inputs. The plan ID binds the action, request ID, project,
  device, expiry, revision and canonical local plan.
- `receipt` includes `id` and `state`. Planning reports `planning` then
  `planned` with `planId`, `fileCount`, `permissions` and `migration`.
  Browser approval binds exactly that plan. An approved preview is read-only.
- `confirm` includes the approved `intent`. The service must atomically claim
  only an unchanged, unexpired, uncancelled approval with a current grant.
  Cancellation is possible until this point. Confirm and receipt return
  `{"ok":true}` only for authorized transitions. The connector sends
  `applying` before the local write and `applied` after success. A failed
  local check can produce `rejected`. Missing receipts never imply success.

## Recovery

If a revision or approval changed, check local edits, sync and request a
fresh preview. If disconnected, verify or replace the grant. Each approved
request has an exclusive marker under `~/.srijika-network`. A replay after
a lost final acknowledgment resends the receipt without repeating file
changes. A crash with an incomplete marker blocks automatic replay. Compare
the checkout and lock with version control, inspect any rollback backups
and restore a consistent revision before syncing. Retire the interrupted
request and use a new ID. Preserve the old marker. Never use an old approval
to repair or overwrite concurrent changes.
