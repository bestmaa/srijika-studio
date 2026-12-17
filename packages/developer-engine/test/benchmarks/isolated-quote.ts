import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

function quote(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('connection', 'close');
  if (req.url !== '/quote' || req.method !== 'POST') {
    res.writeHead(404).end();
    return;
  }
  let body = '';
  req.setEncoding('utf8');
  req.on('error', () => res.destroy());
  req.on('data', (part: string) => {
    body += part;
    if (body.length > 1024) req.destroy();
  });
  req.on('end', () => {
    try {
      const { id, version, gateway, input } = JSON.parse(body) as {
        id: string;
        version: number;
        gateway: string;
        input: { grams: number };
      };
      const grams = input.grams;
      if (
        !Number.isInteger(grams) ||
        grams < 100 ||
        grams > 349 ||
        version !== 1 ||
        gateway !== 'shipping' ||
        typeof id !== 'string' ||
        !/^[a-f0-9-]{36}$/.test(id)
      )
        throw new Error();
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          version,
          id,
          output: { cents: 100 + Math.floor(grams / 10) },
        }),
      );
    } catch {
      res.writeHead(400).end();
    }
  });
}

export async function quoteService() {
  const server = createServer(quote).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing quote listener.');
  return {
    port: address.port,
    close() {
      return new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}
