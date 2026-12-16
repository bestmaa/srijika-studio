import type { AdapterRoute } from './adapter.js';
import { OperationError } from './operation-types.js';
import type { createBackendService } from './service.js';

type Service = Pick<Awaited<ReturnType<typeof createBackendService>>, 'authenticate' | 'execute'>;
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
  if (!reader) return '';
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = '';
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
      body += decoder.decode(chunk.value, { stream: true });
    }
    return body + decoder.decode();
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

export function createDispatcher(
  routes: readonly AdapterRoute[],
  service: Service,
  sessions: boolean,
) {
  const headers = sessions ? { 'cache-control': 'private, no-store' } : new Headers();
  const failure = (status: number, error: string) => Response.json({ error }, { status, headers });
  // Node forwards aborts through weak references. Retain both requests until dispatch settles.
  const pending = new Set<Request[]>();
  return async (request: Request, signal: AbortSignal) => {
    const requests = [request];
    pending.add(requests);
    try {
      signal.throwIfAborted();
      const url = new URL(request.url);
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
      if (Number(request.headers.get('content-length')) > limit)
        return failure(413, 'Request too large.');
      const message = new Request(request, { signal });
      requests.push(message);
      const actor = await service.authenticate(message);
      signal.throwIfAborted();
      let input: unknown;
      if (route.method === 'POST' || route.method === 'PATCH') {
        if (
          message.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !==
          'application/json'
        )
          return failure(415, 'Expected application/json.');
        const body = await readBody(message, signal);
        signal.throwIfAborted();
        if (body === null) return failure(413, 'Request too large.');
        try {
          input = JSON.parse(body);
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
