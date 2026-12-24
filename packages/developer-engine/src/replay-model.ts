import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';

const strict = { additionalProperties: false } as const;
const id = Type.String({ pattern: '^[a-z][a-z0-9_-]{0,63}$' });
const revision = Type.String({ pattern: '^[a-f0-9]{64}$' });
const uint = Type.Integer({ minimum: 0, maximum: 0xffffffff });
const scalar = Type.Union([Type.Number(), Type.Boolean(), Type.Null(), id]);
const fields = Type.Record(id, scalar, { maxProperties: 16, ...strict });
const payload = { kind: id, fields: Type.Optional(fields) };
const sceneRef = Type.Object({ id, revision }, strict);
const tickNo = Type.Integer({ minimum: 0, maximum: 2000 });

const input = Type.Object(
  {
    client: id,
    entity: Type.Optional(id),
    order: uint,
    ...payload,
  },
  strict,
);
const message = Type.Object(
  {
    client: id,
    sequence: uint,
    deliverTick: Type.Optional(Type.Union([tickNo, Type.Null()])),
    ...payload,
  },
  strict,
);
const tick = Type.Object(
  {
    tick: tickNo,
    inputs: Type.Array(input, { maxItems: 256 }),
    messages: Type.Array(message, { maxItems: 256 }),
  },
  strict,
);

export const replayFixtureSchema = Type.Object(
  {
    version: Type.Literal(1),
    synthetic: Type.Literal(true),
    scene: sceneRef,
    seed: uint,
    tickMs: Type.Integer({ minimum: 1, maximum: 1000 }),
    clients: Type.Array(id, { maxItems: 64, uniqueItems: true }),
    ticks: Type.Array(tick, { minItems: 1, maxItems: 2000 }),
  },
  strict,
);

const state = Type.Object(
  {
    clockMs: Type.Number({ minimum: 0, maximum: 2_001_000 }),
    entities: Type.Array(
      Type.Object(
        {
          id,
          components: Type.Record(id, fields, { maxProperties: 32, ...strict }),
        },
        strict,
      ),
      { maxItems: 512 },
    ),
    physics: Type.Array(
      Type.Object({ id, kind: id, a: id, b: id, fields: Type.Optional(fields) }, strict),
      { maxItems: 256 },
    ),
    controllers: Type.Array(
      Type.Object({ client: id, entity: Type.Optional(id), fields }, strict),
      { maxItems: 64 },
    ),
    animation: Type.Array(Type.Object({ id, entity: id, from: id, to: id }, strict), {
      maxItems: 256,
    }),
    network: Type.Array(
      Type.Object(
        {
          client: id,
          connected: Type.Boolean(),
          lastSequence: Type.Union([uint, Type.Null()]),
          fields,
        },
        strict,
      ),
      { maxItems: 64 },
    ),
    unsupported: Type.Optional(
      Type.Array(
        Type.Union([
          Type.Literal('live-network'),
          Type.Literal('system-clock'),
          Type.Literal('unseeded-random'),
          Type.Literal('unsupported-physics'),
          Type.Literal('unsupported-network'),
          Type.Literal('engine-event-order'),
          Type.Literal('unavailable-state'),
        ]),
        { maxItems: 7, uniqueItems: true },
      ),
    ),
  },
  strict,
);

export type ReplaySceneRef = Static<typeof sceneRef>;
export type ReplayFixture = Static<typeof replayFixtureSchema>;
export type ReplayState = Static<typeof state>;
export type ReplayScalar = Static<typeof scalar>;
export type ReplayInput = Static<typeof input>;
export type ReplayMessage = Static<typeof message>;
export type ReplayUnsupported = NonNullable<ReplayState['unsupported']>[number];

const identifier = /^[a-z][a-z0-9_-]{0,63}$/u;
const privateLabel =
  /^(?:__proto__|prototype|constructor|ip|ips|ssid|e-?mail|real[-_]?name|password|passphrase|secret|token|authorization|cookie|credential|chat|message[-_]?body|address|user[-_]?id)(?:[-_]|$)/iu;
export const replayId = (value: unknown): value is string =>
  typeof value === 'string' && identifier.test(value) && !privateLabel.test(value);

type Tree = ReplayScalar | Tree[] | { [key: string]: Tree };
function bounded(value: unknown, max: number): value is Tree {
  let remaining = max;
  function check(item: unknown, depth: number, key?: string): boolean {
    if (--remaining < 0 || depth > 9) return false;
    if (item === null || typeof item === 'boolean') return true;
    if (typeof item === 'number') return Number.isFinite(item);
    if (typeof item === 'string')
      return (
        item.length <= 64 &&
        (replayId(item) || (key === 'revision' && /^[a-f0-9]{64}$/u.test(item)))
      );
    if (Array.isArray(item)) return item.every((entry) => check(entry, depth + 1));
    if (!item || typeof item !== 'object') return false;
    const prototype: unknown = Object.getPrototypeOf(item);
    if (prototype !== Object.prototype && prototype !== null) return false;
    return Object.entries(item).every(([key, entry]) =>
      replayId(key) || /^(?:tickMs|clockMs|deliverTick|lastSequence)$/u.test(key)
        ? check(entry, depth + 1, key)
        : false,
    );
  }
  return check(value, 0);
}

export function stableReplayValue(value: Tree): Tree {
  if (Array.isArray(value)) return value.map(stableReplayValue);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stableReplayValue(value[key]!)]),
    );
  return value;
}

export function fixtureValue(value: unknown) {
  if (!bounded(value, 120_000) || !Value.Check(replayFixtureSchema, value))
    throw new Error('Invalid replay fixture. Use bounded version 1 synthetic input.');
  return value;
}

const unique = <T>(rows: T[], idOf: (row: T) => string) =>
  new Set(rows.map(idOf)).size === rows.length;
export function stateValue(
  value: unknown,
  entities: ReadonlySet<string>,
  clients: ReadonlySet<string>,
) {
  if (!bounded(value, 20_000) || !Value.Check(state, value)) return;
  const { physics, controllers, animation, network } = value;
  if (
    !unique(value.entities, (row) => row.id) ||
    !unique(physics, (row) => row.id) ||
    !unique(controllers, (row) => row.client) ||
    !unique(animation, (row) => row.id) ||
    !unique(network, (row) => row.client) ||
    value.entities.some((row) => !entities.has(row.id)) ||
    physics.some((row) => !entities.has(row.a) || !entities.has(row.b)) ||
    controllers.some(
      (row) => !clients.has(row.client) || (row.entity !== undefined && !entities.has(row.entity)),
    ) ||
    animation.some((row) => !entities.has(row.entity)) ||
    network.length !== clients.size ||
    network.some((row) => !clients.has(row.client)) ||
    Buffer.byteLength(JSON.stringify(value)) > 256 * 1024
  )
    return;
  return value;
}

export function stateTree(state: ReplayState) {
  const stateCollections = {
    entities: Object.fromEntries(state.entities.map(({ id, components }) => [id, components])),
    physics: Object.fromEntries(state.physics.map(({ id, ...rest }) => [id, rest])),
    controllers: Object.fromEntries(state.controllers.map(({ client, ...rest }) => [client, rest])),
    animation: Object.fromEntries(state.animation.map(({ id, ...rest }) => [id, rest])),
    network: Object.fromEntries(state.network.map(({ client, ...rest }) => [client, rest])),
  };
  return stableReplayValue(stateCollections);
}
