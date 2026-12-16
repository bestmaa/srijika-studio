import type { IncomingMessage } from 'node:http';
import { readBody } from './body.ts';

export async function fromNode(message: IncomingMessage, origin: string, signal: AbortSignal) {
  const method = message.method ?? 'GET';
  const path = message.url ?? '/';
  if (!path.startsWith('/api/'))
    return Response.json({ error: 'Unknown operation.' }, { status: 404 });
  const headers = new Headers();
  for (const [key, values] of Object.entries(message.headersDistinct)) {
    if (!values) continue;
    if (key === 'cookie') headers.set(key, values.join('; '));
    else for (const value of values) headers.append(key, value);
  }
  headers.set('host', new URL(origin).host);
  const bytes = await readBody(message, headers);
  if (bytes instanceof Response) return bytes;
  const body = method === 'GET' || method === 'HEAD' ? null : bytes;
  return new Request(origin + path, { method, headers, body, signal });
}
