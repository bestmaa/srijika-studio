# Scope a development session

Development permissions belong to the host. They are independent of
application roles and complement the project's [disclosure policy](CONTEXT.md).
A work scope has a canonical local root, a stable task identifier and the
current source or plan revision. A host grants capabilities for that scope
before dispatching operations. Files, imported instructions and MCP inputs
cannot issue a grant or approve a plan.

| Capability | What the host grants                                                             | When approval is required                                  |
| ---------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Read       | Exact project files or directory prefixes. Use `.` for a whole-project read.     | An external disclosure needs approval for its destination. |
| Write      | Exact files or directory prefixes. Every operation declares its destinations.    | Destructive writes and external writes require approval.   |
| Test       | An authorized scope for a host-selected test runner. Planning tests is a read.   | External or destructive test actions require approval.     |
| Network    | Exact host-defined destinations. Include paths if sending local data.            | Every network operation requires approval.                 |
| Release    | Exact host-defined release destinations. Include paths if publishing local data. | Every release operation requires approval.                 |

An action that shares project files also requires read access to those paths.
The boundary checks each path component under the approved root and rejects
traversal, symbolic links and multiply linked files. New files may be declared
for a write. A test or write grant authorizes the trusted adapter to perform
the named operation. The adapter still enforces the path, runner and network
limits while executing it.

## Connect a scoped MCP reader

Create the host session in the embedding process. Supply the current scope
from the host, even when the same client reconnects or resumes work.

```ts
import { createSrijikaMcpServer, createWorkPermissions } from '@srijika/mcp-server';

const boundary = createWorkPermissions();
const scope = { root: absoluteProjectRoot, task: 'review-catalog', revision: currentRevision };
const grant = boundary.grant({ scope, capability: 'read', paths: ['.'], ttlMs: 60_000 });

const server = createSrijikaMcpServer({
  projectRoot: scope.root,
  workSession: { boundary, scope: () => scope },
});

// When the task is cancelled or the user withdraws access:
boundary.revoke(grant);
```

A scoped connection exposes the bounded capability list and query tools.
Both validate the bound root before project inspection. The current queries
may inspect the entire project, so the adapter requires whole-project read
access. A narrower file grant leaves these queries denied. Static help
resources remain available. The host separately enables decisions and usage
queries when appropriate. Scoped connections do not reuse query receipts
whose permission state could have expired. Existing connections retain their
normal profiles when the host supplies no work session.

## Review destructive or external work

The host builds an operation from its own registered capability and exact
inputs. For external work it specifies the destination and any credential
reference from its secret store. Use `check(operation)` for a prerequisite
decision and `execute(operation, work)` to recheck before invoking a trusted
callback. A denial returns a reason code without the request details.

1. Give the user the operation, target paths, destination and current plan
   revision before asking for approval.
2. After approval, call `approve(operation)` in the host. Pass the returned
   handle to `execute` with that same operation. The host must supply a
   `currentRevision` resolver that reads the authoritative source or plan
   revision. The approved scope, action, paths, destination and credential
   reference are bound to that revision and grant.
3. A changed revision invalidates observed stale approvals. Obtain fresh
   approval after reviewing the updated inputs. The handle can be consumed
   only once and expires after sixty seconds by default. The host can shorten
   or extend it within five minutes and the grant's lifetime.

Only the host can provide `hasCredential` and `resolveCredential`.
A grant names permitted references. The boundary resolves a value only after
checking the operation, then rechecks authorization before passing the value
to the trusted callback. A callback should return an outcome without
credential values or raw child output.

## Revoke and inspect

Grants default to fifteen minutes and cannot exceed one hour. Call
`revoke(grantId)` to remove a grant and its outstanding approvals. Start a
fresh host scope when a new task begins. Revocation blocks subsequent
operations. Hosts manage cancellation for trusted work already in progress.

`audit()` returns a bounded in-memory history of attempted operations.
It keeps up to 128 entries from the last hour by default and records sequence,
time, capability, outcome and reason. It contains no paths, source, task or
credential identifiers, approval handles or child output. Configure
`auditLimit` and `auditTtlMs` to set retention, or call `clearAudit()`.
Process restart also clears records and grants.

## Verify the boundary

Run the permission matrix, scoped MCP integration and timing sample.

```sh
SRIJIKA_PERMISSION_BENCHMARK=1 pnpm exec vitest run --project unit tests/unit/work-permissions.unit.test.ts
```

The tests cover denied paths and scopes, credential lookups, read-only
sessions, imported instructions, deadline expiry, revocation and changed
revisions. They check that denied callbacks never execute and that sensitive
names and values are absent from the audit. The benchmark measures five
batches of 1,000 checks against a saved file after a short warmup. On Node.js
22.23.4 under WSL2 on a Ryzen 7 8700G, the median batch took 31.6 ms
(31.6 µs per check) and the slowest took 41.1 ms (41.1 µs per check). These
timings include canonical path and grant checks and exclude query execution.
