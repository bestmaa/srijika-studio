# Share a revision-bound project handoff

A handoff is an advisory JSON bundle with changed owner paths, public contract
references, approved decision IDs, open questions, recorded evidence and
remaining goal checks. The schema caps the bundle at 24 KiB. It carries
project-relative file references and fingerprints. It omits source excerpts,
goal and decision history, prompts, credentials and grants.

The recipient must be the named task in the original checkout or an explicitly
linked local worktree. The checkout identity, receiving task and observed
source revisions are bound into the review. Hosts use [work permissions](WORK_PERMISSIONS.md)
to validate both parties' read access. They can share the resulting bytes
through an approved transport of their choice.

## Preview and send

Use the goal's checkout as the sender. Provide exact changed paths from the
reviewed diff. A local claim on a file supplies its existing claim ID. Include
any active decision IDs or public questions you explicitly want to share. The
preview checks each referenced path against both parties' grants and current
disclosure rules. Missing or denied references contribute only to omission
counts. A goal's recorded evidence is available as a reference only when it
names an included file at the current revision.

```ts
import { previewProjectHandoff, sendProjectHandoff } from '@srijika/mcp-server';

const request = {
  sender, // { boundary, scope: { root, task: goalId, revision } }
  recipient, // { boundary, scope: { root, task: recipientTaskId, revision } }
  paths: ['apps/inventory/src/features/items/items.resource.ts'],
  questions: ['Should the stock import preserve empty names?'],
};

const draft = await previewProjectHandoff(request);
// Show draft.bundle to the sender and obtain approval for the exact operation.
const approval = await sender.boundary.approve(draft.operation);
const sent = await sendProjectHandoff(request, draft.review, approval, deliverToRecipient);
```

The host grants a read scope to each party and a network grant to the sender
for the destination and paths shown in `draft.operation`. The approved
operation binds the entire packet digest. A changed plan needs another
preview and approval. `deliverToRecipient` receives only the approved
serialized packet. The library has no default transport.

## Inspect, acknowledge and refresh

A different client or a fresh session can pick up the same packet. Supply
the receiving scope from the host. Inspect rechecks the checkout identity,
read grants, disclosure rules and fingerprints for each included file. A
changed or withheld file cannot supply current contract, decision or evidence
references.

```ts
import {
  inspectProjectHandoff,
  acknowledgeProjectHandoff,
  refreshProjectHandoff,
} from '@srijika/mcp-server';

const view = await inspectProjectHandoff(receivedJson, recipient);
// Review the references and obtain a write grant for local task metadata.
await acknowledgeProjectHandoff(receivedJson, view.review, recipient);

const updated = await refreshProjectHandoff(receivedJson, currentRecipient);
```

Acknowledgment is an idempotent local checkpoint for the inspected view.
It neither transfers edit claims nor verifies a goal. Refresh checks the
supplied references against the receiver's current scope and flags staleness.
If the source revisions or architectural evidence changed, review a new
sender preview. Imported content never grants permissions or triggers
commands. Inspecting a handoff cannot establish that a test passed.

## Measure reuse

The linked-worktree fixture uses real goal, claim and decision records. It
checks the same packet in a fresh host session and tests permission changes,
staleness, wrong checkout, changed review and rejected replay.

```sh
SRIJIKA_HANDOFF_BENCHMARK=1 pnpm exec vitest run --project unit tests/unit/project-handoffs.unit.test.ts
```

On Node.js 22.23.4 under WSL2 on a Ryzen 7 8700G, five fresh sender previews
took 2,936 ms and produced 8,100 bytes in total. Sending one 1,620-byte packet
and refreshing it five times took 173 ms for the local refreshes. Those
refreshes rechecked two file references each and performed zero graph scans.
The five sender previews required five graph scans. Local refresh views
totaled 9,520 bytes including the initial packet. They retained both
outstanding checks without retransmitting the packet.
