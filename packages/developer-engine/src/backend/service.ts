import { readCache } from './cache/runtime.js';
import { moduleResult } from './module-result.js';
import { resolveRuntimeBindings } from './binding-runtime.js';
import { verifyRuntimeSchema } from './migrations.js';
import { databaseSchema } from './postgres-plan.js';
import { createGateways } from './gateways.js';
import { databaseDriver, openBackendDatabase, type SqlConnection } from './database.js';
import type { BackendModel } from './model.js';
import { OperationError, type Call, type RuntimeBindings } from './operation-types.js';
import type { ActionDatabase, Scope } from './runtime-bindings.js';
import { backendTable, executeOperation, queryParts } from './execute.js';

type SessionWork<T> = (db: SqlConnection) => Promise<T>;
async function databaseSessions(root: string, model: BackendModel) {
  if ((await databaseDriver(root)) !== 'postgres') {
    const local = await openBackendDatabase(root, 'runtime');
    let queue = Promise.resolve();
    return {
      async run<T>(work: SessionWork<T>) {
        const result = queue.then(() => work(local));
        queue = result.then(
          () => undefined,
          () => undefined,
        );
        return result;
      },
      close: async () => {
        await queue;
        await local.close();
      },
    };
  }
  const url = process.env['DATABASE_URL'];
  if (!url) throw new Error('Set DATABASE_URL for the application role.');
  await verifyRuntimeSchema(root, databaseSchema(model), url);
  const { Pool } = await import('pg');
  const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 10000 });
  return {
    async run<T>(work: SessionWork<T>) {
      const client = await pool.connect();
      try {
        return await work({
          query: (sql, args) => client.query(sql, args),
          script: async (sql) => {
            await client.query(sql);
          },
          close: () => Promise.resolve(),
        });
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

function checkCancellation(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Operation cancelled.', 'AbortError');
}

async function inTransaction<T>(
  conn: SqlConnection,
  work: SessionWork<T>,
  signal?: AbortSignal,
): Promise<T> {
  checkCancellation(signal);
  await conn.query(conn.dialect === 'sqlite' ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try {
    checkCancellation(signal);
    const result = await work(conn);
    checkCancellation(signal);
    await conn.query('COMMIT');
    return result;
  } catch (error) {
    await conn.query('ROLLBACK');
    // A gateway can already have translated cancellation into an operation error.
    if (error instanceof OperationError && error !== signal?.reason) throw error;
    checkCancellation(signal);
    if (
      error instanceof Error &&
      'code' in error &&
      ['23503', '23505', '23514'].includes(String(error.code))
    )
      throw conflict();
    if (
      conn.dialect === 'sqlite' &&
      error instanceof Error &&
      'errcode' in error &&
      typeof error.errcode === 'number' &&
      (error.errcode & 255) === 19
    )
      throw conflict();
    throw error;
  }
}

async function withDatabase<T>(
  conn: SqlConnection,
  task: (db: ActionDatabase) => Promise<T>,
  signal?: AbortSignal,
) {
  let active = true;
  try {
    return await task({
      ...(conn.dialect && { dialect: conn.dialect }),
      async query<Row extends Record<string, unknown>>(sql: string, values?: unknown[]) {
        if (!active) throw new Error('The transaction has ended.');
        checkCancellation(signal);
        const { rows } = await conn.query<Row>(sql, values);
        return { rows };
      },
    });
  } finally {
    active = false;
  }
}

export async function createBackendService(
  root: string,
  model: BackendModel,
  bindings: RuntimeBindings,
) {
  return (await openBackendService(root, model, bindings)).service;
}

export async function openBackendService(
  root: string,
  model: BackendModel,
  input: RuntimeBindings,
) {
  const bindings = resolveRuntimeBindings(model, input);
  return { bindings, service: await startService(root, model, bindings) };
}

async function startService(root: string, model: BackendModel, bindings: RuntimeBindings) {
  if (typeof bindings.authenticate !== 'function')
    throw new Error('Configure an authentication function.');
  const resources = new Map(model.resources.map((r) => [r.id, r]));
  for (const resource of resources.values())
    for (const [name, op] of Object.entries(resource.operations)) {
      if (
        !Object.hasOwn(bindings.policies, op.policy) ||
        typeof bindings.policies[op.policy] !== 'function'
      )
        throw new Error('Missing named policy: ' + op.policy);
      if (
        !['list', 'read', 'create', 'update', 'delete'].includes(name) &&
        typeof bindings.actions?.[resource.id + '.' + name] !== 'function'
      )
        throw new Error('Missing action: ' + resource.id + '.' + name);
    }
  const cache = readCache(bindings.cache);
  const gateways = await createGateways(root, model, bindings.gateways);
  const db = await databaseSessions(root, model).catch(async (error: unknown) => {
    await gateways.close();
    throw error;
  });
  let closing: Promise<void> | undefined;
  async function shutdown() {
    try {
      await gateways.close();
    } finally {
      await db.close();
    }
  }
  async function runTransaction<T>(
    work: SessionWork<T>,
    signal?: AbortSignal,
    committed?: () => Promise<void>,
  ) {
    checkCancellation(signal);
    if (closing) throw new OperationError(503, 'Service closed.');
    return db.run(async (conn) => {
      const result = await inTransaction(conn, work, signal);
      if (committed) await committed();
      return result;
    });
  }
  const routeEntries =
    model.bindings?.routes.filter((route) => route.access === 'managed') ??
    model.resources.flatMap((resource) => Object.values(resource.operations));
  const routes = routeEntries.map(({ method, path }) => ({
    method,
    path,
    code: method + ' ' + path,
  }));
  return {
    async authenticate(request: Request) {
      const actor = await bindings.authenticate(request);
      // Explicit credentials must never inherit privileges from an unrelated session cookie.
      if (actor != null || request.headers.has('authorization') || !bindings.sessionActor)
        return actor;
      return db.run((conn) => bindings.sessionActor!(request, conn));
    },
    close: () => (closing ??= shutdown()),
    transaction<T>(task: (db: ActionDatabase) => Promise<T>, signal?: AbortSignal): Promise<T> {
      return runTransaction((conn) => withDatabase(conn, task, signal), signal, cache?.invalidate);
    },
    async moduleRequest(request: Request) {
      const handle = bindings.modules;
      if (!handle) throw new OperationError(404, 'Unknown module.');
      return db.run(async (conn) => {
        const committed: (() => Promise<void>)[] = [];
        const aborted: (() => Promise<void>)[] = [];
        await conn.query(conn.dialect === 'sqlite' ? 'BEGIN IMMEDIATE' : 'BEGIN');
        const effects = {
          routes,
          afterCommit(task: () => Promise<void>) {
            committed.push(task);
          },
          afterRollback(task: () => Promise<void>) {
            aborted.push(task);
          },
        };
        return moduleResult(
          (sql) => conn.query(sql),
          async () => {
            // Serialize ledger decisions and first-owner creation across processes.
            if (conn.dialect !== 'sqlite')
              await conn.query("SELECT pg_advisory_xact_lock(hashtext('srijika.backend.modules'))");
            const changes = async () =>
              (await conn.query('SELECT total_changes() AS count')).rows[0]?.['count'];
            const measured = cache && conn.dialect === 'sqlite';
            const before = measured ? await changes() : undefined;
            const response = await handle(request, conn, effects);
            if (
              cache &&
              response.ok &&
              (measured
                ? before !== (await changes())
                : !['GET', 'HEAD', 'OPTIONS'].includes(request.method))
            ) {
              committed.unshift(cache.invalidate);
            }
            if (request.signal.aborted && response.ok)
              return Response.json({ error: 'Request cancelled.' }, { status: 499 });
            return response;
          },
          committed,
          aborted,
        );
      });
    },
    async withinRecordScope(this: void, call: Call, scope: Scope) {
      const resource = resources.get(call.resource);
      if (!resource || !call.id) return false;
      return db.run(async (conn) => {
        const q = queryParts(resource, scope, call, conn.dialect);
        return (
          (
            await conn.query(
              'SELECT 1 FROM ' + backendTable(conn, resource.id) + q.condition + ' LIMIT 1',
              q.values,
            )
          ).rows.length > 0
        );
      });
    },
    async execute(call: Call) {
      checkCancellation(call.signal);
      const resource = resources.get(call.resource);
      if (!resource || !Object.hasOwn(resource.operations, call.operation))
        throw new OperationError(404, 'Unknown operation.');
      const op = resource.operations[call.operation]!;
      if (
        bindings.routeAccess &&
        (await bindings.routeAccess(call.actor, op.method + ' ' + op.path)) !== true
      )
        throw new OperationError(403, 'Operation forbidden.');
      const scope = await bindings.policies[op.policy]!(call);
      if (!scope || typeof scope !== 'object')
        throw new OperationError(403, 'Operation forbidden.');
      if (op.path.includes('/:id') !== (call.id !== undefined))
        throw new OperationError(400, 'Invalid record identifier.');
      let after: (() => Promise<void>) | undefined;
      if (call.operation !== 'read' && call.operation !== 'list') after = cache?.invalidate;
      return runTransaction(
        async (conn) => {
          const entry = cache && (await cache.lookup(conn, resource, call, scope));
          if (entry?.hit) return entry.hit;
          const output = await executeOperation(
            conn,
            resource,
            call,
            scope,
            bindings,
            async (name, input, accept) => {
              const result = await gateways.call(
                resource.id + '.' + call.operation,
                name,
                input,
                call.signal,
              );
              if (accept && accept(result) !== true)
                throw new OperationError(502, 'Invalid gateway response.');
              return result;
            },
          );
          if (entry?.publish && output.data && !Array.isArray(output.data)) {
            const { publish } = entry;
            const data = output.data;
            after = () => publish(data);
          }
          return output;
        },
        call.signal,
        async () => {
          await after?.();
        },
      );
    },
  };
}
function conflict() {
  return new OperationError(409, 'The operation conflicts with existing data.');
}
