import type { BackendResource, BackendOperation, FieldType } from './model.js';
import { successStatus } from './ir-validation.js';
export { breakingChanges } from './contract-comparison.js';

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
export function publicContract(model: {
  resources: readonly Pick<BackendResource, 'id' | 'fields' | 'operations'>[];
}): PublicContract {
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
          operations: Object.fromEntries(
            Object.entries(r.operations).map(([name, { method, path, policy, input }]) => [
              name,
              { method, path, policy, ...(input && { input }) },
            ]),
          ),
        },
      ]),
    ),
  };
}

function schema(f: Pick<PublicField, 'type' | 'nullable'>, response = false) {
  const type = f.type === 'boolean' ? 'boolean' : f.type === 'integer' ? 'integer' : 'string';
  const format = f.type === 'uuid' ? 'uuid' : f.type === 'timestamp' ? 'date-time' : undefined;
  return {
    type: f.nullable ? [type, 'null'] : type,
    ...(format && { format }),
    ...(f.type === 'integer' && { format: 'int32', minimum: -2147483648, maximum: 2147483647 }),
    ...(response &&
      f.type === 'timestamp' && {
        pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$',
      }),
  };
}
export function openApi(contract: PublicContract) {
  const paths: Record<string, Record<string, unknown>> = {};
  const error = {
    description: 'Operation error',
    content: {
      'application/json': {
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['error'],
          properties: { error: { type: 'string' } },
        },
      },
    },
  };
  for (const [id, resource] of Object.entries(contract.resources)) {
    const fields = Object.entries(resource.fields);
    const record = {
      type: 'object',
      additionalProperties: false,
      properties: Object.fromEntries(fields.map(([k, f]) => [k, schema(f, true)])),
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
          {
            in: 'query',
            name: 'offset',
            schema: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER, default: 0 },
          },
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
        additionalProperties: false,
        required: ['limit', 'offset', 'hasMore'],
        properties: {
          limit: { type: 'integer', minimum: 1, maximum: 100 },
          offset: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
          hasMore: { type: 'boolean' },
        },
      };
      const output =
        name === 'list'
          ? {
              type: 'object',
              additionalProperties: false,
              required: ['data', 'page'],
              properties: { data: { type: 'array', items: record }, page },
            }
          : {
              type: 'object',
              additionalProperties: false,
              required: ['data'],
              properties: { data: record },
            };
      const status = successStatus(name);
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
