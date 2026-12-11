import type { GatewayCall, GatewayBinding } from './gateway-contract.js';
import type { SqlConnection } from './database.js';
import type { BackendResource } from './model.js';

export type Row = Record<string, unknown>;
export interface Scope {
  where?: Row;
  readable?: readonly string[];
  writable?: readonly string[];
}
export interface Call {
  resource: string;
  operation: string;
  actor: unknown;
  id?: string;
  input?: unknown;
  query?: URLSearchParams;
  signal?: AbortSignal;
}
export interface ActionContext {
  gateway: GatewayCall;
  actor: unknown;
  input: Row;
  row: Row;
  db: Pick<SqlConnection, 'query' | 'dialect'>;
}
export interface RuntimeBindings {
  gateways?: Record<string, GatewayBinding>;
  admin?: {
    graphApps?: (actor: unknown) => readonly string[] | false | Promise<readonly string[] | false>;
    allow: (actor: unknown) => boolean | Promise<boolean>;
  };
  authenticate: (request: Request) => unknown;
  policies: Record<string, (call: Readonly<Call>) => Promise<Scope | false> | Scope | false>;
  actions?: Record<string, (context: ActionContext) => Promise<Row>>;
}
export class OperationError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 502 | 503 | 504,
    message: string,
  ) {
    super(message);
  }
}
export function asRow(value: unknown): Row {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value) as object | null)
  )
    throw new OperationError(400, 'Expected a JSON object.');
  return value as Row;
}
export function project(resource: BackendResource, scope: Scope, row: Row): Row {
  return Object.fromEntries(
    Object.entries(resource.fields)
      .filter(
        ([key, f]) =>
          !f.private &&
          (!scope.readable || scope.readable.includes(key)) &&
          Object.hasOwn(row, key),
      )
      .map(([key]) => [key, row[key]]),
  );
}
export function fieldValue(resource: BackendResource, key: string, value: unknown) {
  const f = resource.fields[key];
  if (!Object.hasOwn(resource.fields, key) || !f) throw new OperationError(400, 'Unknown field.');
  if (value === null && !f.required && !f.primary) return null;
  if (
    (f.type === 'text' && typeof value === 'string') ||
    (f.type === 'integer' &&
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= -2147483648 &&
      value <= 2147483647) ||
    (f.type === 'boolean' && typeof value === 'boolean') ||
    (f.type === 'uuid' &&
      typeof value === 'string' &&
      /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu.test(value)) ||
    (f.type === 'timestamp' &&
      typeof value === 'string' &&
      /^\d{4}-\d{2}-\d{2}T/u.test(value) &&
      Number.isFinite(Date.parse(value)))
  )
    return value;
  throw new OperationError(400, 'Invalid value for ' + key + '.');
}
