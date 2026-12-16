import { Type, type Static, type TProperties, type TSchema } from '@sinclair/typebox';

function closed<T extends TProperties>(properties: T) {
  return Type.Object(properties, { additionalProperties: false });
}
const identifier = Type.String({ pattern: '^[a-z][a-z0-9_]{0,62}$' });
const name = Type.String({ pattern: '^[a-z][a-z0-9-]*$' });
const gateway = Type.String({ pattern: '^[a-z][a-z0-9_-]{0,62}$' });
const binding = Type.String({ pattern: '^[a-z][a-z0-9_]{0,62}\\.[a-z][a-z0-9-]*$' });
const names = <T extends TSchema>(schema: T) => Type.Array(schema, { uniqueItems: true });
const flags = Type.Optional(Type.Boolean());
const input = {
  type: Type.Union([
    Type.Literal('uuid'),
    Type.Literal('text'),
    Type.Literal('integer'),
    Type.Literal('boolean'),
    Type.Literal('timestamp'),
  ]),
  required: flags,
};
const field = closed({
  ...input,
  primary: flags,
  private: flags,
  writable: flags,
  unique: flags,
  filter: flags,
  sort: flags,
  references: Type.Optional(
    Type.String({ pattern: '^[a-z][a-z0-9_]{0,62}\\.[a-z][a-z0-9_]{0,62}$' }),
  ),
});
const strict = { additionalProperties: false };
const operation = closed({
  method: Type.Union([
    Type.Literal('GET'),
    Type.Literal('POST'),
    Type.Literal('PATCH'),
    Type.Literal('DELETE'),
  ]),
  path: Type.String({ pattern: '^/api/[a-z][a-z0-9_]{0,62}(/:id(/[a-z][a-z0-9-]*)?)?$' }),
  policy: name,
  action: Type.Optional(binding),
  input: Type.Optional(Type.Record(identifier, closed(input), strict)),
  success: Type.Union([Type.Literal(200), Type.Literal(201), Type.Literal(204)]),
});
const shape = Type.Record(
  gateway,
  Type.Union([Type.Literal('integer'), Type.Literal('text'), Type.Literal('boolean')]),
  { ...strict, maxProperties: 32 },
);
const gatewayContract = closed({
  operations: Type.Array(binding, { uniqueItems: true, maxItems: 128 }),
  input: shape,
  output: shape,
  timeoutMs: Type.Integer({ minimum: 1, maximum: 30000 }),
  concurrency: Type.Integer({ minimum: 1, maximum: 16 }),
});

export const scalars = {
  uuid: 'hyphenated-uuid',
  text: 'string',
  integer: 'int32',
  boolean: 'boolean',
  timestamp: 'utc-iso8601-milliseconds',
  gatewayInteger: 'safe-json-integer',
} as const;
export const errors = {
  '400': 'invalid-input',
  '403': 'forbidden',
  '404': 'not-found',
  '409': 'conflict',
  '413': 'body-too-large',
  '415': 'unsupported-media-type',
  '500': 'internal-error',
  '502': 'gateway-failed',
  '503': 'gateway-unavailable',
  '504': 'gateway-timeout',
} as const;

function constants(values: Record<string, string>) {
  return closed(
    Object.fromEntries(Object.entries(values).map(([key, value]) => [key, Type.Literal(value)])),
  );
}

export const backendIRSchema = Type.Object(
  {
    kind: Type.Literal('srijika.backend'),
    version: Type.Literal(1),
    scalars: constants(scalars),
    errors: constants(errors),
    resources: Type.Array(
      closed({
        id: identifier,
        fields: Type.Record(identifier, field, strict),
        operations: Type.Record(name, operation, strict),
      }),
    ),
    gateways: Type.Record(gateway, gatewayContract, { ...strict, maxProperties: 64 }),
    requirements: closed({
      policies: names(name),
      actions: names(binding),
      gateways: names(gateway),
      capabilities: names(
        Type.Union([
          Type.Literal('transactions'),
          Type.Literal('policies'),
          Type.Literal('actions'),
          Type.Literal('gateways'),
          Type.Literal('record-locks'),
        ]),
      ),
    }),
  },
  {
    ...strict,
    $schema: 'http://json-schema.org/draft-07/schema#',
    $id: 'urn:srijika:backend:1',
    title: 'Srijika backend IR v1',
  },
);

export type BackendIR = Static<typeof backendIRSchema>;
export type IRResource = BackendIR['resources'][number];
export type IRRequirements = BackendIR['requirements'];
