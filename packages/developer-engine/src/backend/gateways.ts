import { randomUUID } from 'node:crypto';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import {
  maxFrame,
  readGateways,
  validateGatewayValues,
  type GatewayBinding,
} from './gateway-contract.js';
import { nativeWorker } from './gateway-worker.js';
import { OperationError, type Row } from './operation-types.js';
import type { BackendModel } from './model.js';

async function remote(
  url: URL,
  headers: Record<string, string> | undefined,
  body: string,
  signal: AbortSignal,
) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body,
    signal,
    redirect: 'error',
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new OperationError(502, 'Gateway rejected the request.');
  }
  const reader = response.body.getReader(),
    parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxFrame) {
        await reader.cancel();
        throw new OperationError(502, 'Gateway response too large.');
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(parts).toString('utf8');
}

export async function createGateways(
  root: string,
  model: BackendModel,
  bindings: Record<string, GatewayBinding> = {},
) {
  const fs = await SrijikaProjectFileSystem.open(root),
    contracts = await readGateways(root, model);
  const shutdown = new AbortController();
  const entries = new Map<
    string,
    {
      active: number;
      url?: URL;
      headers?: Record<string, string>;
      executable?: string;
      idle: ReturnType<typeof nativeWorker>[];
      all: Set<ReturnType<typeof nativeWorker>>;
    }
  >();
  for (const [id, g] of contracts) {
    const b = Object.hasOwn(bindings, id) ? bindings[id] : undefined;
    if (!b) throw new Error('Missing runtime binding for gateway ' + id);
    const runtime = { active: 0, idle: [], all: new Set<ReturnType<typeof nativeWorker>>() };
    if (g.mode === 'http' && 'url' in b) {
      const url = new URL(b.url);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
        throw new Error('Invalid HTTP gateway destination.');
      entries.set(id, { ...runtime, url, ...(b.headers && { headers: b.headers }) });
    } else if (g.mode === 'native' && 'executables' in b) {
      const path = b.executables[process.platform + '-' + process.arch];
      if (!path) throw new Error('Unsupported platform for gateway ' + id);
      await fs.inspectRegularFile(path);
      entries.set(id, { ...runtime, executable: fs.resolve(path) });
    } else throw new Error('Gateway mode and binding differ: ' + id);
  }
  for (const id of Object.keys(bindings))
    if (!contracts.has(id)) throw new Error('Unknown gateway binding: ' + id);
  return {
    async call(operation: string, name: string, input: Row, requestSignal?: AbortSignal) {
      const g = contracts.get(name),
        runtime = entries.get(name);
      if (!g || !runtime || !g.operations.includes(operation))
        throw new OperationError(403, 'Gateway unavailable to this operation.');
      if (shutdown.signal.aborted || runtime.active >= g.concurrency)
        throw new OperationError(503, 'Gateway busy or closed.');
      validateGatewayValues(input, g.input);
      const requestId = randomUUID(),
        body = JSON.stringify({ version: 1, id: requestId, gateway: name, input });
      if (Buffer.byteLength(body) > maxFrame)
        throw new OperationError(400, 'Gateway input too large.');
      const signal = AbortSignal.any([
        shutdown.signal,
        AbortSignal.timeout(g.timeoutMs),
        ...(requestSignal ? [requestSignal] : []),
      ]);
      runtime.active++;
      let worker: ReturnType<typeof nativeWorker> | undefined;
      try {
        let text: string;
        if (runtime.url) text = await remote(runtime.url, runtime.headers, body, signal);
        else {
          worker = runtime.idle.pop() ?? nativeWorker(runtime.executable!, fs.root);
          const selected = worker;
          if (!runtime.all.has(selected)) {
            runtime.all.add(selected);
            void selected.closed.then(() => {
              runtime.all.delete(selected);
              const i = runtime.idle.indexOf(selected);
              if (i >= 0) runtime.idle.splice(i, 1);
            });
          }
          text = await selected.request(body, signal);
        }
        const output = JSON.parse(text) as {
          version?: unknown;
          id?: unknown;
          output?: unknown;
          error?: unknown;
        };
        if (output?.version !== 1 || output.id !== requestId || output.error !== undefined)
          throw new OperationError(502, 'Gateway returned an incompatible response.');
        const result = validateGatewayValues(output.output, g.output, true);
        if (worker?.usable) runtime.idle.push(worker);
        return result;
      } catch (error) {
        if (worker) await worker.stop();
        if (signal.aborted) throw new OperationError(504, 'Gateway call stopped.');
        if (error instanceof OperationError) throw error;
        throw new OperationError(502, 'Gateway call failed.');
      } finally {
        runtime.active--;
      }
    },
    async close() {
      shutdown.abort();
      await Promise.all([...entries.values()].flatMap((e) => [...e.all].map((w) => w.stop())));
    },
  };
}
