import {
  adapterVersion,
  type AdapterCapability,
  type AdapterContext,
  type AdapterOptions,
  type BackendAdapter,
  type AdapterRoute,
} from './adapter.js';
import { readGateways } from './gateway-contract.js';
import type { BackendModel } from './model.js';
import type { RuntimeBindings } from './runtime-bindings.js';
import { inspectBackendProject } from './compiler.js';
import { createBackendIR } from './ir.js';
import { openBackendService } from './service.js';
import { createDispatcher } from './adapter-dispatch.js';
const capabilities = new Set<AdapterCapability>([
  'sessions',
  'storage',
  'queues',
  'cache',
  'gateways',
]);

function validateList(value: unknown) {
  if (!Array.isArray(value)) throw new Error('Expected arrays of adapter capabilities.');
}

function verifyAdapter(adapter: BackendAdapter, required: readonly AdapterCapability[]) {
  if (adapter?.version !== adapterVersion)
    throw new Error('Unsupported backend adapter version. Expected version 1.');
  if (typeof adapter.start !== 'function' || typeof adapter.close !== 'function')
    throw new Error('Expected adapter start and close functions.');
  validateList(required);
  validateList(adapter.capabilities);
  const offered = new Set(adapter.capabilities);
  for (const name of [...offered, ...required]) {
    if (!capabilities.has(name)) throw new Error('Unknown backend adapter capability.');
    if (!offered.has(name)) throw new Error('Missing adapter capability: ' + name);
  }
}

function ensureActive(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('Adapter cancelled.', 'AbortError');
}

async function startHost(adapter: BackendAdapter, context: AdapterContext) {
  const { signal } = context;
  let abort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(new DOMException('Adapter cancelled.', 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    await Promise.race([
      cancelled,
      Promise.resolve().then(() => {
        ensureActive(signal);
        return adapter.start(context);
      }),
    ]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

export async function startAdapterRuntime(
  root: string,
  bindings: RuntimeBindings,
  adapter: BackendAdapter,
  options: AdapterOptions = {},
  model?: BackendModel,
) {
  const required = options.required ?? [];
  verifyAdapter(adapter, required);
  const stop = new AbortController();
  const signal = options.signal ? AbortSignal.any([stop.signal, options.signal]) : stop.signal;
  ensureActive(signal);
  const { result, gateways } = model
    ? { result: { model }, gateways: await readGateways(root, model) }
    : await inspectBackendProject(root);
  if (!result.model) throw new Error('Backend validation failed. Run srijika backend check.');
  const ir = createBackendIR(result.model, gateways);
  const needs = new Set(required);
  if (bindings.sessionActor) needs.add('sessions');
  if (ir.requirements.capabilities.includes('gateways')) needs.add('gateways');
  verifyAdapter(adapter, [...needs]);
  const canonical = ir.resources.flatMap(({ id, operations }) =>
    Object.entries(operations).map(([operation, { method, path, success }]) =>
      Object.freeze({ resource: id, operation, method, path, success }),
    ),
  );
  const index = new Map(canonical.map((route) => [route.resource + '.' + route.operation, route]));
  const routes: readonly AdapterRoute[] = Object.freeze(
    result.model.bindings?.routes.flatMap((route) => {
      if (route.access !== 'managed') return [];
      const op = index.get(route.operation);
      if (!op) throw new Error('Unknown managed operation.');
      return [
        Object.freeze({
          ...op,
          path: route.path,
          owner: route.owner,
          policy: route.policy,
          canonical: route.canonical,
        }),
      ];
    }) ?? canonical,
  );
  ensureActive(signal);
  const { service, bindings: active } = await openBackendService(root, result.model, bindings);
  const inflight = new Set<Promise<unknown>>();
  const dispatch = createDispatcher(routes, service, root, result.model, active);
  async function track<T>(task: () => Promise<T>): Promise<T> {
    if (closing) throw new DOMException('Adapter closed.', 'AbortError');
    ensureActive(signal);
    const pending = task();
    inflight.add(pending);
    try {
      return await pending;
    } finally {
      inflight.delete(pending);
    }
  }

  let started = false;
  let closing: Promise<void> | undefined;
  const cancel = () => {
    void close().catch(() => undefined);
  };
  async function shutdown() {
    signal.removeEventListener('abort', cancel);
    stop.abort();
    try {
      if (started) await adapter.close();
    } finally {
      await Promise.allSettled(inflight);
      await service.close();
    }
  }
  function close() {
    closing ??= Promise.resolve().then(shutdown);
    return closing;
  }

  try {
    ensureActive(signal);
    started = true;
    await startHost(
      adapter,
      Object.freeze<AdapterContext>({
        routes,
        signal,
        dispatch(request) {
          return track(() => dispatch(request, AbortSignal.any([signal, request.signal])));
        },
        transaction(task, cancellation) {
          return track(() =>
            service.transaction(
              task,
              cancellation ? AbortSignal.any([signal, cancellation]) : signal,
            ),
          );
        },
      }),
    );
    ensureActive(signal);
    signal.addEventListener('abort', cancel, { once: true });
    return { service, close };
  } catch (error) {
    try {
      await close();
    } catch (cleanup) {
      throw new AggregateError([error, cleanup], 'Adapter startup and shutdown failed.', {
        cause: cleanup,
      });
    }
    throw error;
  }
}
