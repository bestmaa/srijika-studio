import type { GatewayCall } from './gateway-contract.js';
import type { SqlConnection } from './database.js';
import type { BackendResource } from './model.js';
import { identifier, table } from './postgres-plan.js';
import {
  asRow,
  fieldValue,
  OperationError,
  project,
  type Call,
  type Row,
  type Scope,
  type RuntimeBindings,
} from './operation-types.js';

export function queryParts(resource: BackendResource, scope: Scope, call: Call) {
  const values: unknown[] = [];
  function bind(value: unknown) {
    values.push(value);
    return '$' + values.length;
  }
  const where: string[] = [];
  function equal(key: string, value: unknown) {
    const normalized = fieldValue(resource, key, value);
    where.push(identifier(key) + (normalized === null ? ' IS NULL' : ' = ' + bind(normalized)));
  }
  for (const [key, value] of Object.entries(scope.where ?? {})) equal(key, value);
  const params = call.query ?? new URLSearchParams();
  let limit = 25,
    offset = 0,
    sort = '"id" ASC';
  if (call.id !== undefined) equal('id', call.id);
  for (const [key, raw] of params) {
    if (call.operation !== 'list' || params.getAll(key).length !== 1)
      throw new OperationError(400, 'Invalid query parameters.');
    if (key === 'limit' || key === 'offset') {
      const n = Number(raw);
      if (
        !/^\d+$/u.test(raw) ||
        !Number.isSafeInteger(n) ||
        (key === 'limit' && (n < 1 || n > 100))
      )
        throw new OperationError(400, 'Invalid pagination.');
      if (key === 'limit') limit = n;
      else offset = n;
      continue;
    }
    const field =
      key === 'sort' ? raw.replace(/^-/u, '') : key.startsWith('filter.') ? key.slice(7) : '';
    const meta = resource.fields[field];
    if (
      !Object.hasOwn(resource.fields, field) ||
      !meta ||
      meta.private ||
      (scope.readable && !scope.readable.includes(field))
    )
      throw new OperationError(400, 'Unknown query field.');
    if (key === 'sort' && meta.sort) {
      sort =
        identifier(field) +
        (raw.startsWith('-') ? ' DESC' : ' ASC') +
        (field === 'id' ? '' : ', "id" ASC');
      continue;
    }
    if (!key.startsWith('filter.') || !meta.filter)
      throw new OperationError(400, 'Unsupported query field.');
    equal(
      field,
      meta.type === 'integer' && /^-?\d+$/u.test(raw)
        ? Number(raw)
        : meta.type === 'boolean' && ['true', 'false'].includes(raw)
          ? raw === 'true'
          : raw,
    );
  }
  return {
    values,
    bind,
    condition: where.length ? ' WHERE ' + where.join(' AND ') : '',
    limit,
    offset,
    sort,
  };
}

function writeValues(resource: BackendResource, scope: Scope, input: Row, create: boolean) {
  const result: Row = Object.create(null) as Row;
  for (const [key, value] of Object.entries(input)) {
    const field = resource.fields[key];
    if (
      !Object.hasOwn(resource.fields, key) ||
      !field?.writable ||
      field.private ||
      (scope.writable && !scope.writable.includes(key))
    )
      throw new OperationError(400, 'Field cannot be written: ' + key);
    result[key] = fieldValue(resource, key, value);
  }
  for (const [key, value] of Object.entries(scope.where ?? {})) {
    if (Object.hasOwn(result, key) && result[key] !== value)
      throw new OperationError(403, 'Record outside policy scope.');
    if (create) result[key] = fieldValue(resource, key, value);
  }
  if (create)
    for (const [key, field] of Object.entries(resource.fields)) {
      if (field.required && !field.primary && result[key] == null)
        throw new OperationError(400, 'Required field: ' + key);
    }
  return result;
}

export async function executeOperation(
  db: SqlConnection,
  resource: BackendResource,
  call: Call,
  scope: Scope,
  bindings: RuntimeBindings,
  gateway: GatewayCall,
) {
  const q = queryParts(resource, scope, call);
  const target = table(resource.id);
  const op = call.operation;
  if (op === 'list') {
    const rows = (
      await db.query(
        'SELECT * FROM ' +
          target +
          q.condition +
          ' ORDER BY ' +
          q.sort +
          ' LIMIT ' +
          q.bind(q.limit + 1) +
          ' OFFSET ' +
          q.bind(q.offset),
        q.values,
      )
    ).rows;
    return {
      data: rows.slice(0, q.limit).map((row) => project(resource, scope, row)),
      page: { limit: q.limit, offset: q.offset, hasMore: rows.length > q.limit },
    };
  }
  if (op === 'create') {
    const input = writeValues(resource, scope, asRow(call.input), true);
    const keys = Object.keys(input);
    const insert = keys.length
      ? ' (' +
        keys.map(identifier).join(',') +
        ') VALUES (' +
        keys.map((_, i) => '$' + (i + 1)).join(',') +
        ')'
      : ' DEFAULT VALUES';
    const row = (
      await db.query('INSERT INTO ' + target + insert + ' RETURNING *', Object.values(input))
    ).rows[0]!;
    return { data: project(resource, scope, row) };
  }
  if (!call.id) throw new OperationError(400, 'A record identifier is required.');
  const row = (
    await db.query(
      'SELECT * FROM ' + target + q.condition + (op === 'read' ? '' : ' FOR UPDATE'),
      q.values,
    )
  ).rows[0];
  if (!row) throw new OperationError(404, 'Record not found.');
  if (op === 'read') return { data: project(resource, scope, row) };
  if (op === 'delete') {
    await db.query('DELETE FROM ' + target + q.condition, q.values);
    return {};
  }
  if (op === 'update') {
    const values = writeValues(resource, scope, asRow(call.input), false);
    const assignments = Object.entries(values).map(
      ([key, value]) => identifier(key) + ' = ' + q.bind(value),
    );
    if (!assignments.length) throw new OperationError(400, 'Provide at least one writable field.');
    const changed = (
      await db.query(
        'UPDATE ' + target + ' SET ' + assignments.join(',') + q.condition + ' RETURNING *',
        q.values,
      )
    ).rows[0]!;
    return { data: project(resource, scope, changed) };
  }
  const action = bindings.actions?.[resource.id + '.' + op];
  if (!action) throw new Error('Missing action implementation.');
  return {
    data: project(
      resource,
      scope,
      await action({ db, row, gateway, input: asRow(call.input ?? {}), actor: call.actor }),
    ),
  };
}
