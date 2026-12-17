import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { beforeAll, expect, it } from 'vitest';
import { clientArtifacts, databaseTypes } from '../src/backend/client-artifact.js';
import type { PublicContract } from '../src/backend/public-contract.js';

const id = '11111111-2222-3333-4444-555555555555';
const stamp = '2026-03-01T00:00:01.123Z';
const legacy = '2026-03-01T05:30:01.123456+05:30';
const page = { limit: 1, offset: 0, hasMore: false };
const row = { id, count: 1, stamp, note: null, paid: false };
const fields = {
  id: { type: 'uuid', nullable: false, writable: false, filter: false, sort: false },
  count: { type: 'integer', nullable: false, writable: true, filter: true, sort: true },
  stamp: { type: 'timestamp', nullable: true, writable: true, filter: true, sort: false },
  note: { type: 'text', nullable: true, writable: true, filter: true, sort: false },
  paid: { type: 'boolean', nullable: true, writable: true, filter: true, sort: false },
} as const;
const policy = 'member';
const contract: PublicContract = {
  version: 1,
  resources: {
    orders: {
      fields,
      operations: {
        list: { method: 'GET', path: '/api/orders', policy },
        create: { method: 'POST', path: '/api/orders', policy },
        read: { method: 'GET', path: '/api/orders/:id', policy },
        update: { method: 'PATCH', path: '/api/orders/:id', policy },
        delete: { method: 'DELETE', path: '/api/orders/:id', policy },
        recount: {
          method: 'POST',
          path: '/api/orders/:id/recount',
          policy,
          input: { count: { type: 'integer', required: true }, stamp: { type: 'timestamp' } },
        },
      },
    },
    archived: { fields, operations: {} },
    receipts: {
      fields,
      operations: { read: { method: 'GET', path: '/api/receipts/:id', policy } },
    },
    tickets: {
      fields,
      operations: { update: { method: 'PATCH', path: '/api/tickets/:id', policy } },
    },
  },
};

type Sdk = {
  decodeRow(resource: string, value: unknown): unknown;
  decodeInput(resource: string, operation: string, value: unknown): unknown;
  decodeResponse(resource: string, operation: string, value: unknown): unknown;
  decodeError(value: unknown): unknown;
  createClient(options: { baseUrl: string; fetch: typeof fetch }): {
    orders: Record<string, (args: unknown) => Promise<unknown>>;
    receipts: object;
    archived: object;
  };
};
let sdk: Sdk;
let dir: string;
beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'sj-client-values-')));
  const files = clientArtifacts(contract);
  await Promise.all(Object.entries(files).map(([name, body]) => writeFile(join(dir, name), body)));
  sdk = (await import(pathToFileURL(join(dir, 'client.mjs')).href)) as Sdk;
  return () => rm(dir, { recursive: true, force: true });
});

function client(send: (url: URL, init?: RequestInit) => Response) {
  return sdk.createClient({
    baseUrl: 'https://example.org',
    fetch: (input, init) =>
      Promise.resolve(send(new URL(input instanceof Request ? input.url : input), init)),
  });
}
const list = { data: [{ count: 1 }], page };
const record = { data: { count: 1 } };

it.each([
  ['list', {}, list, 200, 206],
  ['read', { id }, record, 200, 201],
  ['create', { input: { count: 1 } }, record, 201, 200],
  ['update', { id, input: { count: 1 } }, record, 200, 202],
  ['recount', { id, input: { count: 1 } }, record, 200, 201],
  ['delete', { id }, undefined, 204, 200],
] as const)('requires the exact success status for %s', async (name, args, body, status, other) => {
  const invoke = (code: number) =>
    client(() =>
      code === 204
        ? new Response(null, { status: code })
        : Response.json(body ?? {}, { status: code }),
    ).orders[name]!(args);
  await expect(invoke(status)).resolves.toEqual(body);
  await expect(invoke(other)).rejects.toThrow(/status/);
});

it('keeps legacy timestamp offsets and fractional precision in JSON bodies and encoded filters', async () => {
  const payload = { count: -2147483648, stamp: legacy };
  const query = {
    'filter.stamp': legacy,
    'filter.note': 'A + B & C/?',
    'filter.count': 2147483647,
    'filter.paid': false,
    sort: '-count',
    limit: 100,
    offset: Number.MAX_SAFE_INTEGER,
  };
  const api = client((url, init) => {
    if (init?.method === 'GET') {
      expect(url.pathname).toBe('/api/orders');
      expect(url.search).toBe(
        '?filter.stamp=2026-03-01T05%3A30%3A01.123456%2B05%3A30&filter.note=A+%2B+B+%26+C%2F%3F&filter.count=2147483647&filter.paid=false&sort=-count&limit=100&offset=9007199254740991',
      );
      return Response.json({
        data: [],
        page: { limit: 100, offset: Number.MAX_SAFE_INTEGER, hasMore: false },
      });
    }
    expect(init?.body).toBe(JSON.stringify(payload));
    expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
    return Response.json(
      { data: { stamp } },
      { status: url.pathname === '/api/orders' ? 201 : 200 },
    );
  });
  await api.orders['list']!({ query });
  for (const name of ['create', 'update', 'recount']) {
    const args = name === 'create' ? { input: payload } : { id, input: payload };
    await expect(api.orders[name]!(args)).resolves.toEqual({ data: { stamp } });
  }
});

it('checks full and scoped UTC timestamps without requiring every field in a projection', () => {
  expect(sdk.decodeRow('orders', row)).toEqual(row);
  expect(sdk.decodeResponse('orders', 'read', { data: {} })).toEqual({ data: {} });
  expect(sdk.decodeResponse('orders', 'read', { data: { stamp: null } })).toEqual({
    data: { stamp: null },
  });
  for (const invalid of [
    legacy,
    '2026-02-30T00:00:00.000Z',
    '2026-01-01T00:00:00Z',
    '2026-01-01T00:00:00.1234Z',
    1,
  ]) {
    expect(() => sdk.decodeRow('orders', { ...row, stamp: invalid })).toThrow(/stamp/);
    expect(() => sdk.decodeResponse('orders', 'read', { data: { stamp: invalid } })).toThrow(
      /stamp/,
    );
  }
  expect(() => sdk.decodeRow('orders', { count: 1 })).toThrow(/id/);
});

it('enforces signed int32 values for records, required action inputs and filters', () => {
  for (const count of [-2147483648, 2147483647]) {
    expect(sdk.decodeRow('orders', { ...row, count })).toEqual({ ...row, count });
    expect(sdk.decodeInput('orders', 'recount', { id, input: { count } })).toEqual({
      id,
      input: { count },
    });
  }
  for (const count of [-2147483649, 2147483648, 1.5, null, '1', NaN, Infinity]) {
    expect(() => sdk.decodeInput('orders', 'list', { query: { 'filter.count': count } })).toThrow(
      /count/,
    );
    expect(() => sdk.decodeInput('orders', 'create', { input: { count } })).toThrow(/count/);
    expect(() => sdk.decodeInput('orders', 'recount', { id, input: { count } })).toThrow(/count/);
    expect(() => sdk.decodeResponse('orders', 'create', { data: { count } })).toThrow(/count/);
  }
  const optional = { id, input: { count: 1, stamp: null } };
  expect(sdk.decodeInput('orders', 'recount', optional)).toEqual(optional);
  expect(() => sdk.decodeInput('orders', 'create', { input: {} })).toThrow(/count/);
  expect(() => sdk.decodeInput('orders', 'recount', { id, input: {} })).toThrow(/count/);
  expect(() => sdk.decodeInput('orders', 'update', { id, input: {} })).toThrow(/input/);
});

it('rejects invalid pagination and malformed success and error envelopes', async () => {
  for (const invalid of [
    { limit: 0 },
    { limit: 101 },
    { offset: -1 },
    { offset: 0.1 },
    { offset: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    expect(() => sdk.decodeInput('orders', 'list', { query: invalid })).toThrow();
    expect(() =>
      sdk.decodeResponse('orders', 'list', { data: [], page: { ...page, ...invalid } }),
    ).toThrow();
  }
  for (const invalid of [
    { data: {}, page },
    { data: [{}, {}], page },
    { data: [], page: { ...page, hasMore: true } },
    { data: [], page: { ...page, hasMore: 0 } },
    { data: [], page: { ...page, total: 0 } },
    { ...list, extra: true },
    { data: [{ private_note: 'hidden' }], page },
  ])
    expect(() => sdk.decodeResponse('orders', 'list', invalid)).toThrow();
  expect(() => sdk.decodeResponse('orders', 'read', { data: {}, page })).toThrow();
  expect(() => sdk.decodeResponse('orders', 'delete', {})).toThrow();
  expect(() => sdk.decodeError({ error: 'denied', detail: 'hidden' })).toThrow();
  const bad = client(() => Response.json({ error: 'denied', detail: 'hidden' }, { status: 403 }));
  await expect(bad.orders['list']!({})).rejects.toMatchObject({ status: 403, message: 'HTTP 403' });
});

it('exports only enabled input helpers in source and declaration consumers', async () => {
  const api = client(() => Response.json(record));
  expect(Object.keys(api.receipts)).toEqual(['read']);
  expect(Object.keys(api.archived)).toEqual([]);
  expect(() => sdk.decodeInput('receipts', 'create', { input: { count: 1 } })).toThrow();
  expect(
    databaseTypes({
      resources: [{ id: 'receipts', fields: { private_note: { type: 'text', private: true } } }],
    }),
  ).toContain('private_note');
  const usage = `import type {Client, Resources, Input, Result} from './client.js';
const query:Resources['orders']['query']={'filter.count':1};
const change:Resources['tickets']['update']={stamp:null};
const args:Input<'orders','recount'>={id:'id',input:{count:1}};
const result:Result<'receipts','read'>={data:{}};
// @ts-expect-error creation disabled
type MissingCreate=Resources['receipts']['create'];
// @ts-expect-error updates disabled
type MissingUpdate=Resources['receipts']['update'];
// @ts-expect-error list disabled
type MissingList=Resources['receipts']['query'];
// @ts-expect-error no actions declared
type MissingActions=Resources['receipts']['actions'];
// @ts-expect-error no private row properties
type Private=Resources['receipts']['row']['private_note'];
// @ts-expect-error update-only resources cannot create
type UpdateOnly=Resources['tickets']['create'];
// @ts-expect-error no deletion method
type Disabled=Client['receipts']['delete'];
// @ts-expect-error resources without operations cannot be called
type NoOperations=Input<'archived','read'>;
`;
  const source = join(dir, 'consumer.ts'),
    declarations = join(dir, 'consumer.mts');
  await Promise.all([
    writeFile(source, usage),
    writeFile(declarations, usage.replace('./client.js', './client.mjs')),
  ]);
  const program = ts.createProgram([source, declarations], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
    noUncheckedIndexedAccess: true,
    exactOptionalPropertyTypes: true,
    noPropertyAccessFromIndexSignature: true,
  });
  expect(
    ts
      .getPreEmitDiagnostics(program)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' ')),
  ).toEqual([]);
});
