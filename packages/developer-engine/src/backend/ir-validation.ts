import { Value } from '@sinclair/typebox/value';
import {
  backendIRSchema,
  type BackendIR,
  type IRRequirements,
  type IRResource,
} from './ir-schema.js';
import { isCustomOperation, operationRoute } from './resource.js';
import type { SourceLocation } from './model.js';

const sorted = (values: Iterable<string>) => Array.from(new Set(values)).sort();

export function requirements(
  resources: IRResource[],
  gateways: BackendIR['gateways'],
): IRRequirements {
  const operations = resources.flatMap((r) => Object.values(r.operations));
  const actions = sorted(operations.flatMap((op) => (op.action ? [op.action] : [])));
  const capabilities: IRRequirements['capabilities'] = [];
  if (operations.length) capabilities.push('policies', 'transactions');
  if (actions.length) capabilities.push('actions');
  if (operations.some((op) => op.method !== 'GET' && op.path.includes('/:id')))
    capabilities.push('record-locks');
  if (Object.keys(gateways).length) capabilities.push('gateways');
  return {
    policies: sorted(operations.map((op) => op.policy)),
    actions,
    gateways: Object.keys(gateways).sort(),
    capabilities: capabilities.sort(),
  };
}

function validateNames(path: string, fields: object) {
  for (const name of Object.keys(fields)) {
    if (name === 'constructor' || name === 'prototype' || name === '__proto__')
      throw new Error(path + '/' + name + ': reserved identifier.');
  }
}

function checkResource(resource: IRResource, byId: Map<string, IRResource>) {
  const { id, fields, operations } = resource;
  validateNames(id + '/field', fields);
  validateNames(id + '/operation', operations);
  if (!fields['id']?.primary) throw new Error(id + '/field/id: expected a primary UUID.');
  for (const [key, f] of Object.entries(fields)) {
    const path = id + '/field/' + key;
    if (f.primary && (key !== 'id' || f.type !== 'uuid' || f.writable || f.private))
      throw new Error(path + ': invalid primary key.');
    if (f.private && (f.filter || f.sort || f.writable))
      throw new Error(path + ': invalid private field.');
    if (f.references) {
      const [other, field] = f.references.split('.');
      const target = byId.get(other!)?.fields[field!];
      if (!target || !(target.primary || target.unique) || target.type !== f.type)
        throw new Error(path + ': unresolved reference ' + f.references);
    }
  }
  for (const [name, op] of Object.entries(operations)) {
    const route = operationRoute(id, name);
    const path = id + '/operation/' + name;
    if (op.input) validateNames(path + '/input', op.input);
    if (op.method !== route.method || op.path !== route.path || op.success !== successStatus(name))
      throw new Error(path + ': inconsistent route or response status.');
    if (op.action !== actionId(id, name) || (!op.action && op.input))
      throw new Error(path + ': invalid action binding.');
  }
}

export function successStatus(name: string) {
  return name === 'create' ? 201 : name === 'delete' ? 204 : 200;
}
export function actionId(resource: string, name: string) {
  return isCustomOperation(name) ? resource + '.' + name : undefined;
}

export function parseBackendIR(value: unknown): BackendIR {
  if (!Value.Check(backendIRSchema, value)) {
    const error = Value.Errors(backendIRSchema, value).First();
    throw new Error(
      'Invalid backend IR at ' + (error?.path || '/') + ': ' + (error?.message ?? 'shape mismatch'),
    );
  }
  const byId = new Map<string, IRResource>();
  for (const item of value.resources) {
    if (byId.has(item.id)) throw new Error('Duplicate resource identifier: ' + item.id);
    byId.set(item.id, item);
  }
  for (const item of value.resources) checkResource(item, byId);
  const expected = requirements(value.resources, value.gateways);
  for (const key of Object.keys(expected) as (keyof IRRequirements)[]) {
    if (JSON.stringify([...value.requirements[key]].sort()) !== JSON.stringify(expected[key]))
      throw new Error('Unresolved or inconsistent bindings at requirements.' + key);
  }
  const actions = new Set(expected.actions);
  for (const [name, g] of Object.entries(value.gateways)) {
    for (const operation of g.operations)
      if (!actions.has(operation))
        throw new Error('gateways.' + name + ': unresolved action ' + operation);
    validateNames('gateways/' + name + '/input', g.input);
    validateNames('gateways/' + name + '/output', g.output);
  }
  return value;
}

// Compare a target's declared names without loading its server, callbacks or credentials.
export function checkIRBindings(
  ir: BackendIR,
  available: { [K in keyof IRRequirements]: readonly string[] },
  locations: Record<string, SourceLocation> = {},
) {
  const owners = new Map<string, string>();
  for (const r of ir.resources)
    for (const [key, op] of Object.entries(r.operations)) {
      const path = r.id + '/operation/' + key;
      if (!owners.has(op.policy)) owners.set(op.policy, path);
      if (op.action) owners.set(op.action, path);
    }
  return (Object.keys(ir.requirements) as (keyof IRRequirements)[]).flatMap((kind) => {
    const supplied = new Set(available[kind]);
    return ir.requirements[kind]
      .filter((id) => !supplied.has(id))
      .map((id) => {
        const owner = kind === 'gateways' ? ir.gateways[id]?.operations[0] : id;
        const path = kind !== 'capabilities' && owner ? owners.get(owner) : undefined;
        return {
          kind,
          id,
          path: path ?? 'requirements.' + kind,
          ...(path && locations[path] && { location: locations[path] }),
        };
      });
  });
}
