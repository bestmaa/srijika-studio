import { performance } from 'node:perf_hooks';
import type { SqlConnection } from './database.js';
import { OperationError } from './operation-types.js';
import type {
  PoolEvent,
  PostgresOptions,
  PostgresPool,
  PostgresPoolLimits,
  PostgresSession,
} from './runtime-bindings.js';

function bounded(value: number | undefined, fallback: number, max: number) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1 || value > max)
    throw new RangeError('Invalid PostgreSQL pool limit.');
  return value;
}

export function poolSettings(options: PostgresOptions = {}) {
  const { createPool, observe } = options;
  if (
    (createPool !== undefined && typeof createPool !== 'function') ||
    (observe !== undefined && typeof observe !== 'function')
  )
    throw new TypeError('Invalid PostgreSQL pool callback.');
  const limits = Object.freeze({
    maxConnections: bounded(options.maxConnections, 10, 1000),
    maxWaiting: bounded(options.maxWaiting, 1024, 10000),
    connectionTimeoutMs: bounded(options.connectionTimeoutMs, 10000, 300000),
    idleTimeoutMs: bounded(options.idleTimeoutMs, 10000, 3600000),
  });
  return { limits, createPool, observe };
}

async function defaultPool(
  url: string,
  limits: PostgresPoolLimits,
  idleError: () => void,
): Promise<PostgresPool> {
  const { Pool } = await import('pg');
  const pool = new Pool({
    connectionString: url,
    max: limits.maxConnections,
    connectionTimeoutMillis: limits.connectionTimeoutMs,
    idleTimeoutMillis: limits.idleTimeoutMs,
  });
  pool.on('error', idleError);
  return {
    async connect() {
      const client = await pool.connect();
      return {
        query: (sql, args) => client.query(sql, args),
        release: (discard) => client.release(discard),
      };
    },
    end: () => pool.end(),
  };
}

function unavailable() {
  return new OperationError(503, 'PostgreSQL pool unavailable.');
}

export async function postgresSessions(
  url: string,
  { limits, createPool, observe }: ReturnType<typeof poolSettings>,
) {
  const waiting = new Set<() => void>();
  let active = 0;
  let drained: (() => void) | undefined;
  let closing: Promise<void> | undefined;
  function report(outcome: PoolEvent['outcome'], waitMs = 0) {
    try {
      if (observe)
        void Promise.resolve(
          observe({
            ...limits,
            outcome,
            waitMs,
            active,
            waiting: waiting.size,
          }),
        ).catch(() => {});
    } catch {
      // Metrics must not affect a transaction or delay release.
    }
  }
  let pool: PostgresPool;
  try {
    pool = createPool
      ? await createPool(limits)
      : await defaultPool(url, limits, () => report('idle-error'));
    if (typeof pool.connect !== 'function' || typeof pool.end !== 'function') throw unavailable();
  } catch {
    report('unavailable');
    throw unavailable();
  }
  function free() {
    active--;
    const next = waiting.values().next().value;
    if (next) next();
    else if (!active) drained?.();
  }
  async function release(client: PostgresSession, discard: boolean) {
    try {
      await client.release(discard);
      report(discard ? 'discarded' : 'released');
    } catch {
      // Cleanup cannot change a committed result or replace the transaction error.
      report('release-error');
    } finally {
      free();
    }
  }
  function acquire(): Promise<PostgresSession> {
    if (closing) return Promise.reject(unavailable());
    if (active >= limits.maxConnections && waiting.size >= limits.maxWaiting) {
      report('busy');
      return Promise.reject(unavailable());
    }
    const entered = performance.now();
    const elapsed = () => Math.max(0, performance.now() - entered);
    const controller = new AbortController();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(timeout, limits.connectionTimeoutMs);
      function timeout() {
        waiting.delete(start);
        controller.abort();
        report('timeout', elapsed());
        reject(unavailable());
      }
      function expired() {
        // Promise callbacks can run before an overdue timer gets a turn.
        if (!controller.signal.aborted && elapsed() >= limits.connectionTimeoutMs) timeout();
        return controller.signal.aborted;
      }
      function start() {
        waiting.delete(start);
        active++;
        void Promise.resolve()
          .then(() => {
            if (expired()) throw unavailable();
            return pool.connect(controller.signal);
          })
          .then(
            (client) => {
              clearTimeout(timer);
              if (expired()) {
                // A provider may return a connection after the caller timed out.
                void release(client, true);
                return;
              }
              report('acquired', elapsed());
              resolve(client);
            },
            () => {
              clearTimeout(timer);
              if (!expired()) {
                report('unavailable', elapsed());
                reject(unavailable());
              }
              free();
            },
          );
      }
      if (active < limits.maxConnections) start();
      else waiting.add(start);
    });
  }
  async function shutdown() {
    if (active)
      await new Promise<void>((resolve) => {
        drained = resolve;
      });
    try {
      await pool.end();
    } catch {
      throw unavailable();
    }
  }
  return {
    async run<T>(work: (db: SqlConnection) => Promise<T>) {
      const client = await acquire();
      let discard = true;
      try {
        const value = await work({
          query: (sql, args) => client.query(sql, args),
          script: async (sql) => {
            await client.query(sql);
          },
          close: () => Promise.resolve(),
        });
        discard = false;
        return value;
      } finally {
        await release(client, discard);
      }
    },
    close: () => (closing ??= shutdown()),
  };
}
