# Generate a feature from a resource

Use Srijika CLI 0.22.0. Run `srijika --version` to check your installation. Work in a fresh
API directory initialized with `srijika backend init . --database sqlite` or use the API folder of an existing workspace. Keep your
handwritten declaration and action outside the generated directory.

## Choose operations and fields

In `src/features/orders/orders.resource.ts` declare only the operations
that the service should offer. The example omits delete. The internal
field stays on the server. The public note can be edited.

```ts
export default {
  id: 'orders',
  fields: {
    id: { type: 'uuid', primary: true },
    note: { type: 'text', writable: true },
    internal: { type: 'text', private: true },
  },
  operations: {
    list: { policy: 'staff' },
    create: { policy: 'staff' },
    cancel: { policy: 'staff' },
  },
} as const;
```

Create `src/features/orders/operations/cancel/cancel.action.ts` and register
the action and policy with your [custom host](BACKEND_PATHS.md). A minimal
business hook can project a cancellation response without persisting it.

```ts
export const cancel = (row: Record<string, unknown>) =>
  Promise.resolve({ ...row, note: 'cancelled' });
```

Bind `'orders.cancel': ({ row }) => cancel(row)` in the host's actions.
Authenticate the request and return a scope only for authorized staff in
the named policy. A production cancellation should also check state and
persist the transition in the action transaction. The example does neither.
The integration test in `packages/developer-engine/test/resource-workflow.test.ts`
covers an allowed request, a denied one and a custom response.

## Review and generate

From the API root, inspect the operations, file changes and database preview.
The plan can contain private column names in SQL. Keep it on the server.

```sh
srijika backend workflow . --json
srijika backend workflow . --apply <reviewed-plan-id>
srijika backend workflow . --verify
node --experimental-strip-types --test .srijika/generated/backend/workflow/contract.test.ts
```

Use the returned plan ID in place of the placeholder. Use the same options
for preview, apply and verification. The plan includes all declared resources
so that foreign keys and migration history stay consistent. For another
managed API choose `--target go`, `--target rust` or `--target python`.
Use a compatible database configuration for that backend. The consumers
are TypeScript in every case.

Only reviewed files under `.srijika/generated/backend/workflow/` are replaced.
The command does not write or apply migrations, connect to a database, start
a server or change a custom hook. Follow the [migration guide](BACKEND_DATABASE_SETUP.md)
separately and refresh the plan after migration history changes.
Verification exits with status 1 on drift. Move custom edits outside generated
output and review a fresh plan if a file is missing or edited.

## Connect a form or a separate client

Use `contract.json`, `openapi.json` and the validating `client.ts` from the
output directory. An external frontend can use `--headless` to omit the
editor. Switching to this mode includes the removal of the generated
`admin.ts` in the review. It does not disable a separately mounted admin.

For a browser with a trusted same-origin session, the editor creates a form
for writable fields. Import the generated files into your TypeScript build.
Check capability before mounting the form. The server enforces authorization
on every operation.

```ts
import { editor } from './admin.ts';
import { createClient, decodeInput } from './client.ts';

const client = createClient({ baseUrl: location.origin });
const form = editor('orders', 'create', {}, async (input) => {
  await client.orders.create(decodeInput('orders', 'create', { input }));
});
document.body.append(form);
```

Only create and update produce forms. Wire other operations through the
client. Update submits changed values only. Use a TypeScript configuration
with DOM types, no emit and TypeScript extension imports enabled, or bundle
the source with your app. Run the generated contract tests on a supported
Node.js release and keep service-specific permission tests alongside them.
