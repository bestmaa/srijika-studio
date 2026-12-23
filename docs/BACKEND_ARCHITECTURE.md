# Backend feature and workspace structure

This design specifies the PostgreSQL backend proposed in [#33](https://github.com/bestmaa/srijika-studio/issues/33). It uses the existing frontend ownership rules for React screens and introduces server-owned resources and operations. The examples below describe the target layout for an application.

## Start with one resource

An Orders feature owns the schema, public operations and access decisions for an order. A small resource can fit in one file. Use a TypeScript default export with literal data so the compiler can read declarations without loading application code.

```ts
export default {
  id: 'orders',
  fields: {
    id: { type: 'uuid', primary: true },
    note: { type: 'text', writable: true },
  },
  operations: {
    list: { policy: 'staff' },
    read: { policy: 'staff' },
    create: { policy: 'staff' },
  },
} as const;
```

Here staff can list, read and create orders. The runtime supplies the primary key. The public client exposes the selected operations. Adding an update operation means deciding who may edit a record and which fields they may write. Each operation must name a policy. Applications bind policy names to their authenticated principal and record scope at startup. An unbound policy prevents startup.

## Lay out a workspace

```text
apps/
  api/
    src/
      features/orders/
        orders.resource.ts
        orders.policy.ts
        fields/fulfilment.fields.ts
        operations/cancel/
          cancel.action.ts
          parts/can-cancel.logic.ts
      shared/money/index.ts
      gateways/refunds/refunds.gateway.ts
      server.ts
    migrations/
  admin/                          generated administration app
  storefront/                     optional Next.js customer app
  seller/                         optional Next.js dashboard
packages/
  orders-client/                  exported public types and client
```

Each app owns its routes, build, configuration and deployment. The API can be the only app. With one host, mount the API at `/api`, the enabled admin at `/admin`, the seller dashboard at `/seller` and the storefront at `/`. Match specific mounts before the storefront fallback. Distinct apps cannot claim the same host and mount. A separate admin hostname can mount the admin at its root. A remote frontend needs the service URL, public contract and its own authorization credentials.

The server composition root binds the PostgreSQL data adapter, the Hono HTTP adapter on Node.js, the policy registry and external gateways. Hono translates requests and responses around the same operation entry point used for direct calls. Keep request objects, database rows, database URLs and process handles inside the server. Only versioned public input, result and error schemas cross the boundary. The client artifact can also be distributed outside the workspace.

## Give each operation one owner

For an order cancellation, the action takes an order identifier and a reason. It resolves the authenticated actor, opens a PostgreSQL transaction, loads the order with a row lock, checks record access and calls its private eligibility rule. If eligible, it writes the transition and records the refund request with a unique operation key in the same transaction. Commit before a worker calls the refund gateway. Retry external delivery with that key. A rollback leaves neither the transition nor the request visible. Generic updates must exclude action-owned fields such as order status.

A private part can import public shared capabilities. A second operation in Orders can share a part at the feature root. When Billing also needs the same money calculation, promote it to `shared/money/index.ts` and move both callers to that entry point. Enforce imports from a parent to its private parts and from a consumer to a public entry point. Reject sideways imports into another operation's private parts, cycles among shared capabilities and imports from server modules into any frontend. A gateway owns its transport, version and timeout. The action sees its typed contract.

## Keep authored files small

Every handwritten backend TypeScript source file under the API source root has a [configurable default budget of 28 meaningful lines](BACKEND_ARCHITECTURE_ONLY.md#adjust-the-backend-line-limit). Count distinct physical lines containing syntax tokens, including imports, type declarations and closing delimiters. Blank lines and comment-only lines contribute zero. A line with a trailing comment still counts once. A multiline literal contributes each nonblank line occupied by its token.

For example, a one-line export, a blank line, a comment and two imports count as three meaningful lines. With 27 meaningful lines above a closing brace, that brace is line 28 of the budget. The next declaration produces a diagnostic on its first excess line with the file, span and owner. Extract cohesive behavior into a private part. For a large resource, move named field groups into owner-local `*.fields.ts` files and compose their literal exports in the declaration. The compiler resolves these imports statically and rejects duplicate field keys.

The generator records the relative path, generator version, owner and content digest of each derived artifact in its output manifest. Exclude only verified manifest-owned outputs from the authored budget. A filename or a comment alone cannot turn a handwritten file into generated output. On regeneration, compare the recorded digest, report edits to generated files and preserve developer-owned actions, policies and UI extensions. Versioned SQL migrations become immutable once applied. Subsequent schema changes produce new migrations.

## Trace a change across apps

Use workspace-scoped IDs such as `commerce/api/resource/orders`, `commerce/api/resource/orders/field/status` and `commerce/api/resource/orders/operation/cancel`. Compose these from declared workspace, service, resource, field and operation identifiers. Keep relative source paths and spans as attributes. Moving a file keeps its identity. Changing an identifier requires an explicit rename mapping for migrations and compatibility reporting.

For `Order.status`, record edges from the cancellation precondition, list filter and result schema to the field. Link public client methods to their operations and link each registered screen or test to what it consumes. Reverse traversal can then explain the effect of a field change in the seller dashboard. Report a separately distributed client as an external contract consumer with unknown downstream source. The compiler owns this model and the CLI, Studio, editor and permission-filtered admin consume it.

See [frontend ownership](FEATURE_SLOT_PART_ARCHITECTURE.md), [workspace discovery](MONOREPO.md) and the existing [Payload integration](PAYLOAD_NEXT_INTEGRATION.md) for the corresponding project boundaries.
