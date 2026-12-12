import type { BackendModel, BackendOperation, FieldType } from './model.js';

export interface PublicField {
  type: FieldType;
  nullable: boolean;
  references?: string;
  writable: boolean;
  filter: boolean;
  sort: boolean;
}
export interface PublicResource {
  fields: Record<string, PublicField>;
  operations: Record<string, BackendOperation>;
}
export interface PublicContract {
  version: 1;
  resources: Record<string, PublicResource>;
}
export function publicContract(model: BackendModel): PublicContract {
  return {
    version: 1,
    resources: Object.fromEntries(
      model.resources.map((r) => [
        r.id,
        {
          fields: Object.fromEntries(
            Object.entries(r.fields)
              .filter(([, f]) => !f.private)
              .map(([name, f]) => [
                name,
                {
                  type: f.type,
                  ...(f.references &&
                    model.resources.some((target) =>
                      Object.entries(target.fields).some(
                        ([key, field]) => !field.private && target.id + '.' + key === f.references,
                      ),
                    ) && { references: f.references }),
                  nullable: !(f.primary || f.required),
                  writable: f.writable === true,
                  filter: f.filter === true,
                  sort: f.sort === true,
                },
              ]),
          ),
          operations: r.operations,
        },
      ]),
    ),
  };
}

export function breakingChanges(before: PublicContract, after: PublicContract) {
  if (before.version !== 1 || !before.resources)
    throw new Error('Expected a version 1 public contract.');
  const changes: { resource: string; operations: string[]; reason: string }[] = [];
  for (const [id, r] of Object.entries(before.resources)) {
    const next = Object.hasOwn(after.resources, id) ? after.resources[id] : undefined;
    const operations = Object.keys(r.operations);
    const all = (reason: string) => changes.push({ resource: id, operations, reason });
    if (!next) {
      all('Resource removed');
      continue;
    }
    for (const [name, op] of Object.entries(r.operations)) {
      const updated = Object.hasOwn(next.operations, name) ? next.operations[name] : undefined;
      if (
        !updated ||
        updated.method !== op.method ||
        updated.path !== op.path ||
        updated.policy !== op.policy ||
        JSON.stringify(updated.input) !== JSON.stringify(op.input)
      )
        changes.push({
          resource: id,
          operations: [name],
          reason: 'Operation removed or route or policy changed',
        });
    }
    for (const [key, field] of Object.entries(r.fields)) {
      const updated = Object.hasOwn(next.fields, key) ? next.fields[key] : undefined;
      if (
        !updated ||
        updated.type !== field.type ||
        updated.references !== field.references ||
        updated.nullable !== field.nullable ||
        (field.writable && !updated.writable) ||
        (field.filter && !updated.filter) ||
        (field.sort && !updated.sort)
      )
        all('Field contract changed: ' + key);
    }
    for (const [key, field] of Object.entries(next.fields))
      if (
        !Object.hasOwn(r.fields, key) &&
        field.writable &&
        !field.nullable &&
        r.operations['create']
      )
        changes.push({
          resource: id,
          operations: ['create'],
          reason: 'Required input added: ' + key,
        });
  }
  return changes;
}

function schema(f: Pick<PublicField, 'type' | 'nullable'>) {
  const type = f.type === 'boolean' ? 'boolean' : f.type === 'integer' ? 'integer' : 'string';
  const format = f.type === 'uuid' ? 'uuid' : f.type === 'timestamp' ? 'date-time' : undefined;
  return { type: f.nullable ? [type, 'null'] : type, ...(format && { format }) };
}
export function openApi(contract: PublicContract) {
  const paths: Record<string, Record<string, unknown>> = {};
  const error = {
    description: 'Operation error',
    content: {
      'application/json': {
        schema: { type: 'object', required: ['error'], properties: { error: { type: 'string' } } },
      },
    },
  };
  for (const [id, resource] of Object.entries(contract.resources)) {
    const fields = Object.entries(resource.fields);
    const record = {
      type: 'object',
      additionalProperties: false,
      properties: Object.fromEntries(fields.map(([k, f]) => [k, schema(f)])),
    };
    for (const [name, op] of Object.entries(resource.operations)) {
      const path = op.path.replace('/:id', '/{id}');
      const parameters: unknown[] = [];
      if (path.includes('{id}'))
        parameters.push({
          in: 'path',
          name: 'id',
          required: true,
          schema: { type: 'string', format: 'uuid' },
        });
      if (name === 'list') {
        parameters.push(
          {
            in: 'query',
            name: 'limit',
            schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
          },
          { in: 'query', name: 'offset', schema: { type: 'integer', minimum: 0 } },
        );
        const sort = fields.filter(([, f]) => f.sort).flatMap(([k]) => [k, '-' + k]);
        if (sort.length)
          parameters.push({ in: 'query', name: 'sort', schema: { type: 'string', enum: sort } });
        for (const [k, f] of fields.filter(([, f]) => f.filter))
          parameters.push({
            in: 'query',
            name: 'filter.' + k,
            schema: schema({ ...f, nullable: false }),
          });
      }
      const writable = fields.filter(([, f]) => f.writable);
      const input = ['create', 'update'].includes(name)
        ? {
            type: 'object',
            additionalProperties: false,
            ...(name === 'create'
              ? { required: writable.filter(([, f]) => !f.nullable).map(([key]) => key) }
              : { minProperties: 1 }),
            properties: Object.fromEntries(writable.map(([k, f]) => [k, schema(f)])),
          }
        : op.input
          ? {
              type: 'object',
              additionalProperties: false,
              required: Object.entries(op.input)
                .filter(([, field]) => field.required)
                .map(([key]) => key),
              properties: Object.fromEntries(
                Object.entries(op.input).map(([key, f]) => [
                  key,
                  schema({ type: f.type, nullable: !f.required }),
                ]),
              ),
            }
          : { type: 'object', additionalProperties: true };
      const page = {
        type: 'object',
        required: ['limit', 'offset', 'hasMore'],
        properties: {
          limit: { type: 'integer' },
          offset: { type: 'integer' },
          hasMore: { type: 'boolean' },
        },
      };
      const output =
        name === 'list'
          ? {
              type: 'object',
              required: ['data', 'page'],
              properties: { data: { type: 'array', items: record }, page },
            }
          : { type: 'object', required: ['data'], properties: { data: record } };
      const status = name === 'delete' ? '204' : name === 'create' ? '201' : '200';
      (paths[path] ??= {})[op.method.toLowerCase()] = {
        operationId: id + '.' + name,
        parameters,
        'x-srijika-policy': op.policy,
        ...(['POST', 'PATCH'].includes(op.method) && {
          requestBody: { required: true, content: { 'application/json': { schema: input } } },
        }),
        responses: {
          [status]:
            name === 'delete'
              ? { description: 'Deleted' }
              : { description: 'Success', content: { 'application/json': { schema: output } } },
          '400': error,
          '403': error,
          '404': error,
          '409': error,
          default: error,
          ...(['POST', 'PATCH'].includes(op.method) && { '413': error, '415': error }),
        },
      };
    }
  }
  return { openapi: '3.1.0', info: { title: 'Resource API', version: '1' }, paths };
}
