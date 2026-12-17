import type { SqlConnection } from '../database.js';
import { backendTable, queryParts } from '../execute.js';
import type { BackendResource } from '../model.js';
import { OperationError, type Call, type Scope } from '../operation-types.js';

export async function membership(
  db: SqlConnection,
  resource: BackendResource,
  call: Call,
  scope: Scope,
) {
  const q = queryParts(resource, scope, call, db.dialect);
  const sqlite = db.dialect === 'sqlite';
  const columns = sqlite ? '1 AS present' : 'xmin::text AS revision,ctid::text AS slot';
  const sql =
    'SELECT ' + columns + ' FROM ' + backendTable(db, resource.id) + q.condition + ' LIMIT 1';
  const row = (await db.query(sql, q.values)).rows[0];
  if (!row) throw new OperationError(404, 'Record not found.');
  const version = sqlite ? (await db.query('PRAGMA data_version')).rows[0] : row;
  return { revision: version, condition: q.condition, values: q.values };
}
