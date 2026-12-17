import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { readStaticAdmin } from '../../src/backend/static-admin.js';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
export const pilot = join(repo, 'examples/restaurant-pilot');
const run = promisify(execFile);

async function panel(work: string) {
  const cli = process.env['SRIJIKA_RELEASE_CLI'] ?? join(repo, 'packages/cli/dist/cli.mjs');
  const shop = join(work, 'admin-workspace');
  const out = join(work, 'admin-dist');
  const options = {
    cwd: work,
    timeout: 60000,
    env: { PATH: process.env['PATH'], HOME: process.env['HOME'] },
  };
  await run(
    process.execPath,
    [
      cli,
      'backend',
      'workspace',
      'create',
      shop,
      '--target',
      'typescript',
      '--apps',
      'admin',
      '--database',
      'postgres',
    ],
    options,
  );
  await run(process.execPath, [cli, 'backend', 'admin', 'build', shop, '--out', out], options);
  return readStaticAdmin(out);
}

async function staff(work: string, client: string) {
  const compiler = createRequire(join(repo, 'packages/cli/package.json')).resolve(
    'esbuild/bin/esbuild',
  );
  const bundle = join(work, 'staff.js');
  const cwd = join(pilot, 'web');
  await run(
    compiler,
    [
      'main.ts',
      '--bundle',
      '--format=esm',
      '--target=es2022',
      '--external:./client.mjs',
      '--outfile=' + bundle,
    ],
    { cwd, timeout: 30000 },
  );
  const assets = new Map<string, { body: Buffer; type: string }>();
  await Promise.all(
    [
      ['/staff/', join(cwd, 'index.html'), 'text/html'],
      ['/staff/style.css', join(cwd, 'style.css'), 'text/css'],
      ['/staff/main.js', bundle, 'text/javascript'],
      ['/staff/client.mjs', client, 'text/javascript'],
    ].map(async ([path, file, type]) =>
      assets.set(path!, { body: await readFile(file!), type: type! }),
    ),
  );
  return assets;
}

function forward(upstream: string, req: IncomingMessage, res: ServerResponse) {
  const target = request(
    upstream + req.url,
    {
      headers: { ...req.headers, host: new URL(upstream).host, connection: 'close' },
      method: req.method,
      timeout: 15000,
    },
    (reply) => {
      res.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(res);
    },
  );
  target.once('timeout', () => target.destroy());
  target.once('error', () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  req.pipe(target);
}

export async function publicOrigin(work: string, client: string) {
  const [admin, assets] = await Promise.all([panel(work), staff(work, client)]);
  let forwardAdmin = false;
  let upstream = '',
    origin = '';
  async function serve(req: IncomingMessage, res: ServerResponse) {
    if ('http://' + req.headers.host !== origin || !req.url?.startsWith('/'))
      return res.writeHead(400).end();
    const path = new URL(origin + req.url).pathname;
    if ((path.startsWith('/api/') || (forwardAdmin && path.startsWith('/admin'))) && upstream)
      return forward(upstream, req, res);
    const asset = assets.get(path);
    if (asset && req.method === 'GET')
      return res
        .writeHead(200, {
          'content-type': asset.type + '; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'content-security-policy':
            "default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'",
        })
        .end(asset.body);
    if (path.startsWith('/admin') && req.method === 'GET') {
      const hit = admin(new Request(origin + path));
      if (hit)
        return res.writeHead(hit.status, Object.fromEntries(hit.headers)).end(await hit.text());
    }
    res.writeHead(404).end();
  }
  const server = createServer((req, res) => {
    void serve(req, res).catch(() => res.destroy());
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a loopback address.');
  origin = 'http://127.0.0.1:' + address.port;
  return {
    origin,
    directory: join(work, 'admin-dist'),
    pointAt(next: string, serveAdmin = false) {
      if (next && (!/^http:\/\/127\.0\.0\.1:\d+$/u.test(next) || new URL(next).origin !== next))
        throw new Error('Invalid upstream.');
      forwardAdmin = serveAdmin;
      upstream = next;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
