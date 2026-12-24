import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { openInspectionSource, type InspectionHost } from '@srijika/developer-engine';
import { explorerPage, explorerScript, explorerStyles } from './page.js';
import { explorerGraph } from './server-model.js';

export type { ExplorerGraph, ExplorerLink, ExplorerRow } from './server-model.js';

export interface ExplorerOptions {
  port?: number;
  editor?: InspectionHost;
  dashboard?: (offset: number, pageRevision?: string) => Promise<unknown>;
}
export interface ExplorerServer {
  url: string;
  close: () => Promise<void>;
}

async function openBody(req: IncomingMessage) {
  if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? '')) return;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    if (!Buffer.isBuffer(chunk)) return;
    size += chunk.length;
    if (size > 8192) return;
    chunks.push(chunk);
  }
  let input: unknown;
  try {
    input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    return;
  }
  if (
    !input ||
    typeof input !== 'object' ||
    Object.keys(input).length !== 2 ||
    !('id' in input) ||
    typeof input.id !== 'string' ||
    !input.id ||
    input.id.length > 2048 ||
    !('revision' in input) ||
    typeof input.revision !== 'string' ||
    !/^[0-9a-f]{64}$/.test(input.revision)
  )
    return;
  return { id: input.id, revision: input.revision };
}

export async function startExplorer(
  root: string,
  { port = 0, editor, dashboard }: ExplorerOptions = {},
): Promise<ExplorerServer> {
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error('Invalid explorer port.');
  root = resolve(root);
  const scope = '/' + randomBytes(24).toString('hex') + '/';
  const graph = explorerGraph(root, { editor: !!editor, dashboard: !!dashboard });
  const panels = new Map<string, Promise<string>>();
  let closed = false;
  let opening = false;

  async function serve(req: IncomingMessage, res: ServerResponse) {
    const origin = 'http://' + host;
    const site = req.headers['sec-fetch-site'];
    if (
      closed ||
      req.headers.host !== host ||
      (req.headers.origin !== undefined && req.headers.origin !== origin) ||
      (site !== undefined && site !== 'none' && site !== 'same-origin') ||
      !req.url?.startsWith(scope)
    ) {
      // The scoped policy itself contains the private URL.
      res.writeHead(403, {
        Connection: 'close',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'",
      });
      res.end();
      return;
    }
    function send(status: number, body: string, mime = 'application/json') {
      res.writeHead(status, {
        'Content-Type': mime + '; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'X-Frame-Options': 'DENY',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Security-Policy': [
          "default-src 'none'",
          "base-uri 'none'",
          "frame-ancestors 'none'",
          "form-action 'none'",
          'script-src ' + origin + scope + 'app.js',
          'style-src ' + origin + scope + 'app.css',
          "connect-src 'self'",
          'img-src data:',
        ].join('; '),
      });
      res.end(body);
    }
    function reject(status: number, error: string) {
      res.setHeader('Connection', 'close');
      req.resume();
      send(status, JSON.stringify({ error, dashboard: !!dashboard }));
    }
    const route = req.url.slice(scope.length);
    if (req.method === 'GET') {
      if (route === '' || route === '?tab=activity' || /^\?node=[^&#]{1,8192}$/.test(route))
        return send(
          200,
          dashboard ? explorerPage.replace('id="tasks" hidden', 'id="tasks"') : explorerPage,
          'text/html',
        );
      if (route === 'app.js') return send(200, explorerScript, 'text/javascript');
      if (route === 'app.css') return send(200, explorerStyles, 'text/css');
    }
    if (req.headers['x-srijika-view'] !== '1') return reject(403, 'Access denied.');
    try {
      if (req.method === 'GET') {
        const query = /^graph(?:\?base=([a-f0-9]{64})?)?$/.exec(route);
        if (query) return send(200, await graph(query[1] ?? ''));
        const panel = /^dashboard(?:\?offset=(0|[1-9]\d{0,5})(?:&page=([a-f0-9]{64}))?)?$/.exec(
          route,
        );
        if (panel) {
          if (!dashboard) return reject(503, 'Dashboard unavailable.');
          const offset = Number(panel[1] ?? 0);
          const key = offset + ':' + (panel[2] ?? '');
          if (!panels.has(key)) {
            if (panels.size >= 8) return reject(429, 'Dashboard busy.');
            const work = dashboard(offset, panel[2])
              .then((value) => {
                const text = JSON.stringify(value);
                if (!text || Buffer.byteLength(text) > 256 * 1024)
                  throw new Error('Dashboard too large.');
                return text;
              })
              .finally(() => panels.delete(key));
            panels.set(key, work);
          }
          return send(200, await panels.get(key)!);
        }
      }
      if (req.method === 'POST' && route === 'open') {
        const input = await openBody(req);
        if (!input) return reject(400, 'Invalid selection.');
        if (!editor) return send(200, JSON.stringify({ status: 'unavailable' }));
        if (opening) return reject(409, 'Review in progress.');
        opening = true;
        try {
          const status = await openInspectionSource(
            root,
            input,
            {
              approve: (node) => !closed && !res.destroyed && editor.approve(node),
              open: (location) => {
                if (closed || res.destroyed) throw new Error('View closed.');
                return editor.open(location);
              },
            },
            { cache: 'memory' },
          );
          return send(200, JSON.stringify({ status }));
        } finally {
          opening = false;
        }
      }
      return reject(400, 'Invalid request.');
    } catch {
      return reject(503, 'View unavailable.');
    }
  }
  let active = 0;
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, (req, res) => {
    if (active >= 32) {
      res.writeHead(429, { Connection: 'close' });
      res.end();
      return;
    }
    active++;
    res.once('close', () => {
      active--;
    });
    void serve(req, res).catch(() => res.destroy());
  });
  server.maxConnections = 32;
  await new Promise<void>((accept, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      accept();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Explorer address unavailable.');
  const host = '127.0.0.1:' + address.port;
  let closing: Promise<void> | undefined;
  return {
    url: 'http://' + host + scope,
    close() {
      closed = true;
      return (closing ??= new Promise<void>((accept, reject) => {
        server.close((error) => (error ? reject(error) : accept()));
        server.closeAllConnections();
      }));
    },
  };
}
