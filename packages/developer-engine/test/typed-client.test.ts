import { mkdtemp, writeFile, readFile, mkdir, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import ts from 'typescript';
import { it, expect } from 'vitest';
import { exportBackend } from '../src/backend/export.js';
import { initializeBackend } from '../src/backend/database.js';
import { applyBackendSetup, inspectBackendSetup } from '../src/backend/setup.js';
import { createBackendHttpApp } from '../src/backend/http.js';
import { inspectBackend } from '../src/backend/compiler.js';

const source = `export default {id:'orders',fields:{
id:{type:'uuid',primary:true},note:{type:'text',writable:true,required:true,filter:true},
count:{type:'integer',writable:true},parent:{type:'uuid',references:'orders.id'},internal:{type:'text',private:true}},
operations:{list:{policy:'staff'},create:{policy:'staff'},update:{policy:'staff'},cancel:{policy:'staff',input:{reason:{type:'text',required:true}}}}};`;
function typecheck(files: string[]) {
  const program = ts.createProgram(files, {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    skipLibCheck: true,
    strict: true,
    noUncheckedIndexedAccess: true,
    exactOptionalPropertyTypes: true,
    noPropertyAccessFromIndexSignature: true,
    types: [],
  });
  return ts
    .getPreEmitDiagnostics(program)
    .map((d) => [
      d.file?.fileName.split('/').at(-1),
      d.file?.getLineAndCharacterOfPosition(d.start ?? 0).line,
      ts.flattenDiagnosticMessageText(d.messageText, ' '),
    ]);
}
type Sdk = {
  decodeInput: (r: string, op: string, v: unknown) => unknown;
  decodeResponse: (r: string, op: string, v: unknown) => unknown;
  decodeError: (v: unknown) => unknown;
  decodeRow: (r: string, v: unknown) => unknown;
  createClient: (o: { baseUrl: string; mount?: string; fetch: typeof fetch }) => {
    orders: {
      create: (a: unknown) => Promise<{ data: { id: string } }>;
      list: (a?: unknown) => Promise<unknown>;
      update: (a: unknown) => Promise<unknown>;
    };
  };
};
it('checks generated types, scoped envelopes, custom inputs and field drift', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'typed-export-')));
  try {
    await initializeBackend(root, 'sqlite');
    const p = join(root, 'src/features/orders');
    await mkdir(join(p, 'operations/cancel'), { recursive: true });
    await writeFile(
      join(p, 'operations/cancel/cancel.action.ts'),
      'export const actionName="cancel";',
    );
    await writeFile(join(p, 'orders.resource.ts'), source);
    const result = await exportBackend(root);
    const dir = join(root, result.directory);
    for (const file of result.files)
      expect(await readFile(join(dir, file), 'utf8')).not.toContain('internal');
    expect(await readFile(join(root, result.serverDirectory, 'rows.ts'), 'utf8')).toContain(
      'internal',
    );
    const usage = `import {createClient, type Resources} from './client.js';
const client=createClient({baseUrl:'https://example.org',mount:'/shop'});
client.orders.create({input:{note:'test', count:null}});
client.orders.list({query:{'filter.note':'test'}});
client.orders.cancel({id:'id',input:{reason:'duplicate'}});
const target:Resources['orders']['relations']['parent']='orders.id';
void target;
// @ts-expect-error missing required value
client.orders.create({input:{count:2}});
// @ts-expect-error empty change
client.orders.update({id:'id',input:{}});
// @ts-expect-error disabled operation
client.orders.delete({id:'id'});
// @ts-expect-error action field type
client.orders.cancel({id:'id',input:{reason:1}});`;
    await writeFile(join(dir, 'consumer.ts'), usage);
    await writeFile(join(dir, 'browser.mts'), usage.replace('./client.js', './client.mjs'));
    expect(
      typecheck([
        join(dir, 'consumer.ts'),
        join(dir, 'browser.mts'),
        join(root, result.serverDirectory, 'rows.ts'),
      ]),
    ).toEqual([]);
    const sdk = (await import(pathToFileURL(join(dir, 'client.mjs')).href)) as Sdk;
    const urls: string[] = [];
    const mounted = (mount?: string) =>
      sdk.createClient({
        baseUrl: 'https://example.org/ignored/',
        ...(mount === undefined ? {} : { mount }),
        fetch: (url, init) => {
          if (!(url instanceof URL)) throw new Error('Expected a URL.');
          urls.push(url.href);
          return Promise.resolve(
            Response.json(
              init?.method === 'GET'
                ? { data: [], page: { limit: 25, offset: 0, hasMore: false } }
                : { data: { note: 'ok' } },
            ),
          );
        },
      });
    const id = 'f0000000-0000-0000-0000-000000000001';
    await mounted('/stock/').orders.list({ query: { 'filter.note': 'A & B' } });
    await mounted('/shop/price').orders.update({ id, input: { note: 'ok' } });
    await mounted('/').orders.list();
    await mounted().orders.list();
    expect(urls).toEqual([
      'https://example.org/stock/api/orders?filter.note=A+%26+B',
      'https://example.org/shop/price/api/orders/' + id,
      'https://example.org/api/orders',
      'https://example.org/api/orders',
    ]);
    for (const mount of [
      '//',
      '//host',
      'x',
      '/shop//orders',
      '/../',
      '/%2e',
      '/x?y',
      '/x#y',
      '/' + 'x'.repeat(256),
    ]) {
      expect(() => mounted(mount)).toThrow('mount');
    }
    expect(() => sdk.decodeRow('orders', { note: 'missing id' })).toThrow();
    expect(() => sdk.decodeError({ error: [] })).toThrow();
    expect(() => sdk.decodeInput('orders', 'list', { query: { limit: 101 } })).toThrow();
    expect(() => sdk.decodeResponse('orders', 'list', { data: [], page: {} })).toThrow();
    expect(() => sdk.decodeResponse('orders', 'create', { data: { count: 2.5 } })).toThrow();
    expect(() => sdk.decodeResponse('orders', 'create', { data: { internal: 'no' } })).toThrow();
    expect(sdk.decodeResponse('orders', 'create', { data: { count: null } })).toEqual({
      data: { count: null },
    });
    await applyBackendSetup(root, (await inspectBackendSetup(root)).planId);
    const api = await createBackendHttpApp(root, (await inspectBackend(root)).model!, {
      authenticate: () => true,
      policies: { staff: () => ({}) },
      actions: { 'orders.cancel': ({ row }) => Promise.resolve(row) },
    });
    try {
      const client = sdk.createClient({
        baseUrl: 'http://localhost',
        fetch: async (url, init) => api.app.request(url instanceof URL ? url.href : url, init),
      });
      const { data } = await client.orders.create({ input: { note: 'test' } });
      const cancel = async (reason: unknown) =>
        api.app.request('/api/orders/' + data.id + '/cancel', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ reason }),
        });
      expect((await cancel(42)).status).toBe(400);
      expect((await cancel('duplicate')).status).toBe(200);
    } finally {
      await api.close();
    }
    const controller = new AbortController();
    controller.abort();
    const stopped = sdk.createClient({
      baseUrl: 'http://localhost',
      fetch: (_url, init) => {
        init?.signal?.throwIfAborted();
        return Promise.reject(new Error('missing signal'));
      },
    });
    await expect(stopped.orders.list({ signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    const bad = sdk.createClient({
      baseUrl: 'http://localhost',
      fetch: () => Promise.resolve(Response.json({ error: 'No access' }, { status: 403 })),
    });
    await expect(bad.orders.list()).rejects.toMatchObject({ status: 403, message: 'No access' });
    await writeFile(join(p, 'orders.resource.ts'), source.replace('note:', 'memo:'));
    const revised = await exportBackend(root, result.directory + '/contract.json');
    expect(revised.breakingChanges.length).toBeGreaterThan(0);
    for (const file of ['client.ts', 'openapi.json', 'contract.json']) {
      const text = await readFile(join(root, revised.directory, file), 'utf8');
      expect(text).toContain('"memo"');
      expect(text).not.toContain('"note"');
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
