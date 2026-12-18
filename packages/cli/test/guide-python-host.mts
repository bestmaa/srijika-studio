import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

export const example = `import { createClient } from './packages/api-client/client.mjs';
const { orders } = createClient({
  baseUrl: process.env.API,
  headers: { authorization: 'Bearer ' + process.env.ORDERS_EDIT_TOKEN },
});
const note = 'Counter order';
const existing = await orders.list({ query: { 'filter.note': note } });
const row = existing.data[0] ?? (await orders.create({ input: { note } })).data;
const { data } = await orders.cancel({ id: row.id, input: { reason: 'Changed order' } });
if (data.status !== 'cancelled' || 'internal_note' in data) throw Error('Unexpected row');
console.log(data.id, data.status, existing.data.length);`;

export function environment(api: string, host?: string) {
  const paths = [join(api, 'src'), join(api, '.srijika/generated/backend/python')];
  if (host) paths.unshift(host);
  return { PATH: '', PYTHONNOUSERSITE: '1', PYTHONPATH: paths.join(delimiter) };
}

async function ready(api: string) {
  for (let i = 0; i < 60; i++) {
    const reply = await fetch(api + '/api/orders', {
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    }).catch(() => undefined);
    if (!reply) {
      await delay(80);
      continue;
    }
    await reply.body?.cancel();
    assert.equal(reply.status, 403);
    return;
  }
  throw Error('Expected a protected Orders API on loopback.');
}

export async function exerciseHost(project: string, python: string, host?: string) {
  const api = join(project, 'apps/api');
  const token = randomUUID();
  const server = spawn(python, ['-B', '-m', 'server'], {
    cwd: api,
    env: { ...environment(api, host), SRIJIKA_PORT: '0', ORDERS_EDIT_TOKEN: token },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: server.stdout });
  const stopped = new Promise<boolean>((resolve) => {
    server.once('error', () => {
      lines.close();
      resolve(false);
    });
    server.once('close', (code, signal) =>
      resolve(code === 0 || code === 130 || signal === 'SIGINT'),
    );
  });
  const bound = setTimeout(() => server.kill('SIGKILL'), 30000);
  let receipt: string;
  try {
    const first = await lines[Symbol.asyncIterator]().next();
    assert(
      !first.done && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/u.test(first.value),
      'Expected a loopback address',
    );
    const url = first.value;
    await ready(url);
    const processResult = promisify(execFile)(process.execPath, ['--input-type=module', '-'], {
      cwd: project,
      env: { PATH: '', API: url, ORDERS_EDIT_TOKEN: token },
      timeout: 15000,
    });
    processResult.child.stdin?.end(example);
    receipt = (await processResult).stdout.trim();
  } finally {
    clearTimeout(bound);
    lines.close();
    server.kill('SIGINT');
    const force = setTimeout(() => server.kill('SIGKILL'), 8000);
    const clean = await stopped;
    clearTimeout(force);
    assert(clean, 'The Python host failed to stop cleanly.');
  }
  assert(!(await readdir(join(api, '.srijika/local-db'))).includes('owner.lock'));
  return receipt;
}
