import type { AdapterRoute } from './adapter.js';
import { OperationError } from './operation-types.js';
import type { createBackendService } from './service.js';

import type { BackendModel } from './model.js';
import type { RuntimeBindings } from './runtime-bindings.js';
import { protectedRoutes } from './adapter-protected.js';

type Service = Awaited<ReturnType<typeof createBackendService>>;
const limit = 1024 * 1024;

function match(routes: readonly AdapterRoute[], method: string, path: string) {
  const parts = path.split('/');
  for (const route of routes) {
    if (route.method !== method) continue;
    const segments = route.path.split('/');
    if (parts.length !== segments.length) continue;
    const id = parts[segments.indexOf(':id')];
    if (segments.every((segment, i) => (segment === ':id' ? !!id : segment === parts[i]))) {
      return { route, id };
    }
  }
}

async function readBody(request: Request, signal: AbortSignal) {
  const reader = request.body?.getReader();
  if (!reader) return undefined;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let bytes = 0;
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > limit) {
        cancel();
        return null;
      }
      chunks.push(new Uint8Array(chunk.value));
    }
    return new Blob(chunks);
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

export function createDispatcher(
  routes: readonly AdapterRoute[],
  service: Service,
  root: string,
  model: BackendModel,
  bindings: RuntimeBindings,
) {
  const special = protectedRoutes(root, model, bindings, service);
  const sessions = !!bindings.sessionActor;
  // Node forwards aborts through weak references. Retain both requests until dispatch settles.
  const pending = new Set<Request[]>();
  return async (request: Request, signal: AbortSignal) => {
    const url = new URL(request.url);
    const reserved =
      url.pathname.startsWith('/api/_modules/') || url.pathname.startsWith('/api/_admin/');
    const headers = sessions || reserved ? { 'cache-control': 'private, no-store' } : new Headers();
    const failure = (status: number, error: string) =>
      Response.json({ error }, { status, headers });
    const requests = [request];
    pending.add(requests);
    try {
      signal.throwIfAborted();
      if (Number(request.headers.get('content-length')) > limit)
        return failure(413, 'Request too large.');
      const body = await readBody(request, signal);
      signal.throwIfAborted();
      if (body === null) return failure(413, 'Request too large.');
      const message = new Request(url, {
        method: request.method,
        headers: request.headers,
        signal,
        ...(body && { body }),
      });
      requests.push(message);
      if (reserved) return (await special(message, url)) ?? failure(404, 'Unknown operation.');
      const found = match(routes, request.method, url.pathname);
      if (!found) return failure(404, 'Unknown operation.');
      const { route, id } = found;
      const origin = request.headers.get('origin');
      if (
        sessions &&
        route.method !== 'GET' &&
        request.headers.has('cookie') &&
        origin &&
        origin !== (process.env['SRIJIKA_ORIGIN'] || url.origin)
      )
        return failure(403, 'Origin denied.');
      const actor = await service.authenticate(message);
      if (
        route.canonical === false &&
        bindings.routeAccess &&
        (await bindings.routeAccess(actor, route.method + ' ' + route.path)) !== true
      )
        return failure(403, 'Operation forbidden.');
      signal.throwIfAborted();
      let input: unknown;
      if (route.method === 'POST' || route.method === 'PATCH') {
        if (
          message.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !==
          'application/json'
        )
          return failure(415, 'Expected application/json.');
        try {
          input = JSON.parse((await body?.text()) ?? '');
        } catch {
          return failure(400, 'Invalid JSON.');
        }
      }
      const result = await service.execute({
        resource: route.resource,
        operation: route.operation,
        actor,
        input,
        ...(id && { id: decodeURIComponent(id) }),
        signal,
        query: url.searchParams,
      });
      return route.success === 204
        ? new Response(null, { status: 204, headers })
        : Response.json(result, { status: route.success, headers });
    } catch (error) {
      if (signal.aborted) throw new DOMException('Request cancelled.', 'AbortError');
      if (error instanceof OperationError) return failure(error.status, error.message);
      if (error instanceof URIError) return failure(400, 'Invalid record identifier.');
      return failure(500, 'Operation failed.');
    } finally {
      pending.delete(requests);
    }
  };
}
