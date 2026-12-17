import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { isDeepStrictEqual } from 'node:util';
import type { Host } from './hosts.js';

interface Access {
  token: string;
  readerToken: string;
}
const item = { title: 'Widget', stock: 10, ready: true };
const empty = { data: [], page: { limit: 25, offset: 0, hasMore: false } };
const forbidden = { error: 'Operation forbidden.' };

export function checkOrigin(line: unknown): string {
  if (
    typeof line !== 'string' ||
    !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/u.test(line) ||
    new URL(line).origin !== line
  )
    throw new Error('Expected a loopback service.');
  return line;
}

export async function withHost(
  host: Host,
  cpus: string,
  run: (pid: number, origin: string, startupMs: number) => Promise<void>,
) {
  const start = performance.now();
  const child = spawn('/usr/bin/taskset', ['-c', cpus, host.binary, ...host.args], {
    cwd: host.cwd,
    env: { ...host.env, GOMAXPROCS: '2', TOKIO_WORKER_THREADS: '2' },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: child.stdout });
  const closed = new Promise<number | null>((resolve) => {
    child.once('error', () => {
      lines.close();
      resolve(null);
    });
    child.once('close', resolve);
  });
  const timer = setTimeout(() => child.kill('SIGKILL'), 15000);
  let code: number | null;
  try {
    const line = await lines[Symbol.asyncIterator]().next();
    clearTimeout(timer);
    const origin = checkOrigin(line.value);
    if (!child.pid) throw new Error('Service failed to start.');
    await run(child.pid, origin, performance.now() - start);
  } finally {
    clearTimeout(timer);
    lines.close();
    child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 5000);
    code = await closed;
    clearTimeout(force);
  }
  if (code !== 0) throw new Error('Service failed to shut down cleanly.');
}

function verify(status: number, expectedStatus: number, body: unknown, expected: unknown) {
  if (status !== expectedStatus || !isDeepStrictEqual(body, expected))
    throw new Error('Unexpected response.');
}
async function request(url: string, token: string, method: string, input?: unknown) {
  const start = performance.now();
  const response = await fetch(url, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token && { authorization: 'Bearer ' + token }),
    },
    ...(input !== undefined && { body: JSON.stringify(input) }),
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  const text = await response.text();
  const elapsedNs = Math.round((performance.now() - start) * 1e6);
  if (
    response.status !== 204 &&
    response.headers.get('content-type')?.split(';')[0] !== 'application/json'
  )
    throw new Error('Expected JSON.');
  const body: unknown = text ? JSON.parse(text) : null;
  if ((!text && response.status !== 204) || (text && response.status === 204))
    throw new Error('Unexpected entity.');
  return { status: response.status, body, elapsedNs };
}

export async function checkEmpty(origin: string, access: Access) {
  const read = await request(origin + '/api/items', access.readerToken, 'GET');
  verify(read.status, 200, read.body, empty);
  return read.elapsedNs / 1e6;
}

export async function checkAccess(origin: string, access: Access) {
  await checkEmpty(origin, access);
  for (const who of ['', 'unknown', access.readerToken]) {
    const reply = await request(origin + '/api/items', who, 'POST', item);
    verify(reply.status, 403, reply.body, forbidden);
  }
  const result = await crud(origin, access, 1, 1);
  if (result.errors) throw new Error('CRUD response mismatch.');
  await checkEmpty(origin, access);
}

export async function crud(
  origin: string,
  { token, readerToken }: Access,
  concurrency: number,
  count: number,
) {
  const url = origin + '/api/items';
  const samplesNs: number[] = [];
  let errors = 0;
  async function cycle() {
    const create = await request(url, token, 'POST', item);
    const id = (create.body as { data?: { id?: unknown } } | null)?.data?.id;
    if (typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(id))
      throw new Error('Invalid identity.');
    const data = { ...item, id, stocked: null };
    verify(create.status, 201, create.body, { data });
    samplesNs.push(create.elapsedNs);
    const record = url + '/' + id;
    const read = await request(record, readerToken, 'GET');
    verify(read.status, 200, read.body, { data });
    samplesNs.push(read.elapsedNs);
    const patch = await request(record, token, 'PATCH', { stock: 2 });
    verify(patch.status, 200, patch.body, { data: { ...data, stock: 2 } });
    samplesNs.push(patch.elapsedNs);
    const remove = await request(record, token, 'DELETE');
    verify(remove.status, 204, remove.body, null);
    samplesNs.push(remove.elapsedNs);
  }
  const started = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async (_, lane) => {
      for (let i = lane; i < count; i += concurrency) {
        try {
          await cycle();
        } catch {
          errors++;
          break;
        }
      }
    }),
  );
  return {
    samplesNs,
    elapsedNs: Math.round((performance.now() - started) * 1e6),
    errors,
    skipped: count * 4 - samplesNs.length - errors,
  };
}
