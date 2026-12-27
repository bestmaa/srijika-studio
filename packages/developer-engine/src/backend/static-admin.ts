import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';

export function staticAdminConfig(mount: unknown, brand: unknown) {
  if (
    typeof mount !== 'string' ||
    mount.length > 160 ||
    !/^(?:\/[a-z0-9-]+)+$/u.test(mount) ||
    /^\/(?:api|readyz)(?:\/|$)/u.test(mount)
  )
    throw new Error('Choose an admin mount such as /admin or /ops/desk, outside /api and /readyz.');
  if (
    typeof brand !== 'string' ||
    !brand.trim() ||
    Array.from(brand).length > 120 ||
    /\p{Cc}/u.test(brand)
  )
    throw new Error('Use 1 to 120 printable characters for the admin brand.');
  return { version: 1 as const, mount, brand };
}

const types: Record<string, string> = {
  'index.html': 'text/html',
  'admin.css': 'text/css',
  'admin.js': 'text/javascript',
  'admin.json': 'application/json',
  'team.js': 'text/javascript',
  'graph.js': 'text/javascript',
};

export async function readStaticAdmin(directory: string) {
  if (!(await lstat(directory)).isDirectory())
    throw new Error('Expected an admin build directory.');
  const files = new Map<string, string>();
  async function load(name: string) {
    const path = join(directory, name);
    const info = await lstat(path);
    if (!info.isFile() || !info.size || info.size > (name === 'admin.json' ? 4096 : 1048576))
      throw new Error('Invalid static admin asset ' + name);
    const input = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const checked = await input.stat();
      if (
        !checked.isFile() ||
        checked.dev !== info.dev ||
        checked.ino !== info.ino ||
        checked.size !== info.size
      )
        throw new Error('Static admin asset changed during startup.');
      const bytes = await input.readFile();
      if (bytes.length !== checked.size)
        throw new Error('Static admin asset changed during startup.');
      files.set(name, new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } finally {
      await input.close();
    }
  }
  for (const name of ['index.html', 'admin.json', 'admin.js', 'admin.css']) await load(name);
  if (files.get('index.html')!.includes('data-panels="split"')) {
    await load('team.js');
    await load('graph.js');
  }
  const config: unknown = JSON.parse(files.get('admin.json')!);
  if (
    !config ||
    typeof config !== 'object' ||
    !('version' in config) ||
    config.version !== 1 ||
    !('mount' in config) ||
    !('brand' in config) ||
    Object.keys(config).length !== 3
  )
    throw new Error('Invalid admin.json.');
  const { mount } = staticAdminConfig(config.mount, config.brand);
  return function route(request: Request) {
    const path = new URL(request.url).pathname;
    if (
      !['GET', 'HEAD'].includes(request.method) ||
      !(path === mount || path.startsWith(mount + '/'))
    )
      return;
    const part = path.slice(mount.length + 1);
    const file = !part || /^[\w-]+(?:\/[\w-]+)*$/u.test(part) ? 'index.html' : part;
    if (!files.has(file) || part === 'index.html') return;
    return new Response(request.method === 'HEAD' ? null : files.get(file), {
      headers: {
        'Content-Type': types[file] + '; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy':
          "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; form-action 'self'",
      },
    });
  };
}
