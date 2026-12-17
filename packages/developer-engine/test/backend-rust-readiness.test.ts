import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from 'pg';
import { expect, it } from 'vitest';
import {
  approved,
  type Candidate,
  container,
  native,
  refused,
  testHost,
} from './rust-candidate.js';
import { check, workspace } from './rust-identity.js';
import { bounded, prepare, release } from './rust-operations.js';
import { withPostgres } from './rust-postgres.js';

const bin = process.env['SRIJIKA_TEST_POSTGRES_BIN'];
const rust = !!bin && process.env['SRIJIKA_TEST_RUST'] === '1';
const docker = process.env['SRIJIKA_TEST_DOCKER'] === '1';

async function rehearsal(run: (candidate: Candidate, admin: Client) => Promise<void>) {
  const work = await realpath(await mkdtemp(join(tmpdir(), 'candidate-')));
  try {
    const example = await prepare(work);
    const binary = await release(example, work);
    await testHost(example, work);
    await withPostgres(work, bin!, async ({ runtime, admin, url }) => {
      const api = await workspace(work, admin, url, example);
      const history = await approved(work, api);
      const read = async () =>
        (
          await admin.query<{ id: string; checksum: string }>(
            'SELECT id,checksum FROM srijika_meta.migrations ORDER BY id',
          )
        ).rows;
      const before = await read();
      await run({ work, binary, url: runtime, token: randomUUID(), history }, admin);
      expect(await read()).toEqual(before);
    });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

function audit(logs: string, requests: Map<string, number>) {
  const lines = logs.trim().split('\n');
  expect(lines.length).toBe(requests.size);
  for (const line of lines) {
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(line) as Record<string, unknown>;
    } catch {
      throw new Error('Expected one structured event per request.');
    }
    check(
      Object.keys(event).sort(),
      ['duration_ms', 'request_id', 'status'],
      'Only public trace attributes',
    );
    const id = String(event['request_id']);
    const time = event['duration_ms'];
    expect(Number.isSafeInteger(time) && Number(time) >= 0, 'Elapsed time in milliseconds').toBe(
      true,
    );
    check(
      requests.has(id) && requests.get(id) === event['status'],
      true,
      'Match the response and log once',
    );
    requests.delete(id);
  }
  expect(requests.size).toBe(0);
}

async function probe(c: Candidate, admin: Client, host: typeof native) {
  const requests = new Map<string, number>();
  const marker = randomUUID();
  const logs = await host(c, async (origin) => {
    async function get(path: string, status: number, init: RequestInit = {}) {
      const res = await bounded(origin + path, {
        ...init,
        headers: { 'x-request-id': marker, ...init.headers },
      });
      const id = res.headers.get('x-request-id') ?? '';
      check(res.status, status, 'Expected candidate status ' + status);
      check(
        /^([0-9a-f]{8})-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(id) &&
          !requests.has(id) &&
          id !== marker,
        true,
        'Unique server request identifier',
      );
      requests.set(id, status);
      expect(res.headers.get('cache-control')).toContain('no-store');
      return res.json() as Promise<unknown>;
    }
    const ready = async (value: boolean) =>
      check(
        await get('/readyz', value ? 200 : 503),
        { ready: value },
        'Readiness without internal details',
      );
    await ready(true);
    await get('/api/orders', 403);
    const headers = { authorization: 'Bearer ' + c.token, cookie: 'sj_session=' + marker };
    const result = await get('/api/orders?filter.note=' + marker, 200, { headers });
    check(
      result,
      { data: [], page: { limit: 25, offset: 0, hasMore: false } },
      'Existing Orders response',
    );
    await get('/api/orders', 400, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: '{' + marker,
    });
    await get('/api/_admin/capabilities', 404, { headers });
    await get('/api/_modules/auth/status', 404, { headers });
    await admin.query("INSERT INTO srijika_meta.migrations VALUES('999999',repeat('a',64))");
    try {
      await ready(false);
    } finally {
      await admin.query("DELETE FROM srijika_meta.migrations WHERE id='999999'");
    }
    await ready(true);
  });
  const secrets = [
    c.token,
    marker,
    c.url,
    new URL(c.url).password,
    'sj_session',
    'authorization',
    '/api/',
  ];
  check(
    secrets.some((s) => logs.includes(s)),
    false,
    'Omit headers, path, query, body and connection details',
  );
  audit(logs, requests);
}

it.runIf(rust)(
  'refuses an unapproved release, detects drift and emits redacted correlation events',
  async () => {
    await rehearsal(async (c, admin) => {
      const wrong = { ...c, history: join(c.work, 'wrong.json') };
      await writeFile(wrong.history, JSON.stringify([['000001', '0'.repeat(64)]]));
      await refused(wrong);
      await refused(wrong, ['--direct']);
      await writeFile(wrong.history, '[]');
      await refused(wrong);
      await refused({ ...c, history: 'history.json' });
      check(await native(c, async () => {}), '', 'Immediate shutdown on the first address line');
      await probe(c, admin, native);
    });
  },
  540_000,
);

it.runIf(rust && docker)(
  'runs the API-only candidate as an unprivileged container without Node',
  async () => {
    await rehearsal((c, admin) => probe(c, admin, container));
  },
  720_000,
);
