import { randomUUID } from 'node:crypto';
import { lstat, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { SrijikaProjectFileSystem } from '../../../project-filesystem.js';

export function trustedOrigin(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Choose an HTTPS origin.');
  }
  if (
    (value !== url.origin && value !== url.origin + '/') ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname)))
  )
    throw new Error('Choose an HTTPS origin without credentials, query or path.');
  return url.origin;
}

// Never expose error bodies, headers, redirects or underlying transport diagnostics.
export async function fetchText(url: string, limit: number, token?: string, body?: object) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, {
      redirect: 'error',
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
      headers: {
        ...(token && { Authorization: 'Bearer ' + token }),
        ...(body && { 'Content-Type': 'application/json' }),
      },
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    });
    if (
      response.status !== 200 ||
      !response.body ||
      Number(response.headers.get('content-length')) > limit
    )
      throw new Error();
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) throw new Error();
      chunks.push(value);
    }
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new Error('Remote request failed. Check access, connection and response size.');
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}

export function parseResponse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error('Malformed remote response.');
  }
}

function inside(root: string, path: string) {
  const part = relative(root, path);
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep);
}

export async function privateStorage(project: string) {
  const root = join(homedir(), '.srijika-network');
  if (inside(project, root) || inside(root, project))
    throw new Error('Keep private storage outside the project.');
  await mkdir(root, { mode: 0o700, recursive: true });
  const fs = await SrijikaProjectFileSystem.open(root);
  const info = await lstat(fs.root);
  if (
    inside(project, fs.root) ||
    inside(fs.root, project) ||
    (process.getuid && (info.mode & 0o077 || info.uid !== process.getuid()))
  )
    throw new Error('Use private network storage owned by the current user.');
  return {
    async read(name: string, limit: number) {
      if (!(await fs.isRegularFile(name))) return undefined;
      const file = await fs.inspectRegularFile(name);
      if (
        file.nlink !== 1 ||
        (process.getuid && (file.mode & 0o077 || file.uid !== process.getuid()))
      )
        throw new Error('Unsafe private state file.');
      const { data } = await fs.readBytes(name, limit);
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
    },
    async save(name: string, source: string) {
      const tmp = fs.resolve(randomUUID());
      await writeFile(tmp, source, { flag: 'wx', mode: 0o600 });
      try {
        await rename(tmp, fs.resolve(name));
      } finally {
        await rm(tmp, { force: true });
      }
    },
    async create(name: string, source: string) {
      await writeFile(fs.resolve(name), source, { flag: 'wx', mode: 0o600 });
    },
    async remove(name: string) {
      await rm(fs.resolve(name), { force: true });
    },
  };
}
