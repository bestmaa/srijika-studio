import type { IncomingMessage, ServerResponse } from 'node:http';
import { fromNode } from './request.ts';
import { toNode } from './response.ts';

type Dispatch = (request: Request) => Promise<Response>;

export async function exchange(
  req: IncomingMessage,
  res: ServerResponse,
  origin: string,
  dispatch: Dispatch,
) {
  const client = new AbortController();
  res.once('close', () => {
    if (!res.writableFinished) client.abort();
  });
  try {
    const request = await fromNode(req, origin, client.signal);
    const response = request instanceof Response ? request : await dispatch(request);
    await toNode(res, response, client.signal);
  } catch {
    if (res.headersSent || client.signal.aborted) res.destroy();
    else
      res
        .writeHead(500, { 'content-type': 'application/json' })
        .end('{"error":"Operation failed."}');
  }
}
