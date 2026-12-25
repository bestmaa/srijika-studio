import { Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import type { BackendOperation } from './model.js';
import type { PublicContract } from './public-contract.js';

const closed = { additionalProperties: false };
const id = Type.String({ pattern: '^[a-z][a-z0-9_]{0,62}$' });
const name = Type.String({ pattern: '^[a-z][a-z0-9-]*$' });
const type = Type.Union([
  Type.Literal('uuid'),
  Type.Literal('integer'),
  Type.Literal('timestamp'),
  Type.Literal('boolean'),
  Type.Literal('text'),
]);
const field = Type.Object(
  {
    type,
    nullable: Type.Boolean(),
    writable: Type.Boolean(),
    filter: Type.Boolean(),
    sort: Type.Boolean(),
    references: Type.Optional(Type.String()),
  },
  closed,
);
const input = Type.Record(
  id,
  Type.Object({ type, required: Type.Optional(Type.Boolean()) }, closed),
  closed,
);
const operation = Type.Object(
  {
    method: Type.Union([
      Type.Literal('GET'),
      Type.Literal('POST'),
      Type.Literal('PATCH'),
      Type.Literal('DELETE'),
    ]),
    path: Type.String({ pattern: '^/' }),
    policy: name,
    input: Type.Optional(input),
  },
  closed,
);
const resource = Type.Object(
  { fields: Type.Record(id, field, closed), operations: Type.Record(name, operation, closed) },
  closed,
);
const contract = Type.Object(
  { version: Type.Literal(1), resources: Type.Record(id, resource, closed) },
  closed,
);

function* incompatibleInputs(previous: BackendOperation, current: BackendOperation) {
  if (!current.input) return;
  if (!previous.input) {
    yield 'Unrestricted input replaced by declared fields';
    return;
  }
  for (const [key, field] of Object.entries(previous.input)) {
    if (!Object.hasOwn(current.input, key)) yield 'Input removed: ' + key;
    else if (field.type !== current.input[key]!.type) yield 'Input type changed: ' + key;
  }
  for (const [key, field] of Object.entries(current.input))
    if (field.required && (!Object.hasOwn(previous.input, key) || !previous.input[key]!.required))
      yield 'Required input added: ' + key;
}

export function readPublicContract(value: unknown): PublicContract {
  if (!Value.Check(contract, value)) throw new Error('Expected a version 1 public contract.');
  return value;
}

export function breakingChanges(before: unknown, after: PublicContract) {
  if (!Value.Check(contract, before)) throw new Error('Expected a version 1 public contract.');
  const changes: { resource: string; operations: string[]; reason: string }[] = [];
  for (const [id, r] of Object.entries(before.resources)) {
    const next = Object.hasOwn(after.resources, id) ? after.resources[id] : undefined;
    const operations = Object.keys(r.operations);
    const report = (reason: string, affected = operations) =>
      changes.push({ resource: id, operations: affected, reason });
    if (!next) {
      report('Resource removed');
      continue;
    }
    for (const [name, op] of Object.entries(r.operations)) {
      const updated = Object.hasOwn(next.operations, name) ? next.operations[name] : undefined;
      if (!updated) {
        report('Operation removed', [name]);
        continue;
      }
      if (op.method !== updated.method || op.path !== updated.path) report('Route changed', [name]);
      if (op.policy !== updated.policy) report('Policy changed', [name]);
      for (const reason of incompatibleInputs(op, updated)) report(reason, [name]);
    }
    const records = operations.filter(
      (op) => op !== 'delete' && Object.hasOwn(next.operations, op),
    );
    for (const [key, field] of Object.entries(r.fields)) {
      const updated = Object.hasOwn(next.fields, key) ? next.fields[key] : undefined;
      const affected = records.filter(
        (op) =>
          !updated ||
          updated.type !== field.type ||
          updated.references !== field.references ||
          updated.nullable !== field.nullable ||
          ((op === 'create' || op === 'update') && field.writable && !updated.writable) ||
          (op === 'list' && ((field.filter && !updated.filter) || (field.sort && !updated.sort))),
      );
      if (affected.length) report('Field contract changed: ' + key, affected);
    }
    const hasCreate = records.includes('create');
    for (const [key, field] of Object.entries(next.fields)) {
      const added = !Object.hasOwn(r.fields, key);
      if (added && records.length) report('New response field: ' + key, records);
      if (
        hasCreate &&
        field.writable &&
        !field.nullable &&
        (added || !r.fields[key]!.writable || r.fields[key]!.nullable)
      )
        report('Required input added: ' + key, ['create']);
    }
  }
  return changes;
}
