// @vitest-environment jsdom
import { mkdtemp, writeFile, readFile, mkdir, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { act, renderHook, waitFor } from '@testing-library/react';
import { it, expect } from 'vitest';
import ts from 'typescript';
import { exportBackend } from '../src/backend/export.js';

type Page = { data: { note?: string }[] };
type Hooks = {
  orders: {
    useList: (arg: { query: Record<string, string> }) => { data?: Page };
    useCreate: () => { run: (arg: { input: { note: string } }) => Promise<unknown> };
  };
};
type Factory = (client: unknown, options?: { sessionKey: string }) => Hooks;
async function checkIsolation(create: Factory) {
  const calls: { signal: AbortSignal; finish: (page: Page) => void }[] = [];
  const list = ({ signal }: { signal: AbortSignal }) =>
    new Promise<Page>((finish) => calls.push({ signal, finish }));
  const client = { orders: { list } };
  const go = create({ orders: { list } });
  const rust = create(client);
  const account = create(client, { sessionKey: 'other' });
  const rendered: (string | undefined)[] = [];
  const view = renderHook(
    (hooks: Hooks) => {
      const note = hooks.orders.useList({ query: {} }).data?.data[0]?.note;
      rendered.push(note);
      return note;
    },
    { initialProps: go },
  );
  const resolve = (index: number, note: string) =>
    act(async () => {
      calls[index]!.finish({ data: [{ note }] });
      await Promise.resolve();
    });
  try {
    await resolve(0, 'go');
    expect(view.result.current).toBe('go');
    rendered.length = 0;
    view.rerender(rust);
    expect(rendered.every((value) => value === undefined)).toBe(true);
    expect(calls[0]!.signal.aborted).toBe(true);
    await resolve(1, 'rust');
    expect(view.result.current).toBe('rust');
    view.rerender(account);
    expect(view.result.current).toBeUndefined();
    expect(calls).toHaveLength(3);
    view.rerender(rust);
    expect(calls[2]!.signal.aborted).toBe(true);
    await resolve(3, 'current');
    await resolve(2, 'stale');
    expect(view.result.current).toBe('current');
  } finally {
    view.unmount();
  }
}
it('exports opt-in hooks, cancels stale reads and refreshes a filtered page after a mutation', async () => {
  const root = await realpath(await mkdtemp(join(process.cwd(), '.hooks-')));
  try {
    const dir = join(root, 'src/features/orders');
    await mkdir(join(dir, 'operations/cancel'), { recursive: true });
    await writeFile(
      join(dir, 'operations/cancel/cancel.action.ts'),
      'export const actionName="cancel";',
    );
    await writeFile(
      join(dir, 'orders.resource.ts'),
      `export default {id:'orders',fields:{
  id:{type:'uuid',primary:true},note:{type:'text',writable:true,filter:true}},
  operations:{list:{policy:'staff'},read:{policy:'staff'},create:{policy:'staff'},update:{policy:'staff'},cancel:{policy:'staff'}}};`,
    );
    const plain = await exportBackend(root);
    expect(plain.files).not.toContain('hooks.ts');
    const result = await exportBackend(root, undefined, { react: true });
    const output = join(root, result.directory);
    const file = join(output, 'hooks.ts');
    const src = await readFile(file, 'utf8');
    expect(src).toContain('useCancel');
    expect(src).not.toContain('useDelete');
    const fixture = join(output, 'consumer.ts');
    await writeFile(
      fixture,
      `import {createHooks} from './hooks.js';
  import {createClient} from './client.js';
  const hooks=createHooks(createClient({baseUrl:'http://localhost',mount:'/north'}), {sessionKey: 'account-1'});
  hooks.orders.useRead({id:'sample'});
  hooks.orders.useList({query:{limit:1}});
  hooks.orders.useCancel().run({id:'sample',input:{}});
  // @ts-expect-error operation is disabled
  hooks.orders.useDelete();`,
    );
    const variants: string[] = [];
    for (const method of ['list', 'create']) {
      await writeFile(
        join(dir, 'orders.resource.ts'),
        `export default {id:'orders',fields:{id:{type:'uuid',primary:true},note:{type:'text', writable:true}},operations:{${method}:{policy:'staff'}}};`,
      );
      const variant = await exportBackend(root, undefined, { react: true });
      variants.push(join(root, variant.directory, 'hooks.ts'));
    }
    const program = ts.createProgram([fixture, ...variants], {
      noUnusedLocals: true,
      noUnusedParameters: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      noEmit: true,
      skipLibCheck: true,
      strict: true,
      exactOptionalPropertyTypes: true,
      noUncheckedIndexedAccess: true,
      types: [],
    });
    expect(
      ts
        .getPreEmitDiagnostics(program)
        .map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' ')),
    ).toEqual([]);
    const built = join(root, 'hooks.mjs');
    await writeFile(
      built,
      ts.transpileModule(src, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      }).outputText,
    );
    const { createHooks } = (await import(pathToFileURL(built).href)) as {
      createHooks: Factory;
    };
    await checkIsolation(createHooks);
    const reads: { query: Record<string, string>; signal: AbortSignal }[] = [];
    const hooks = createHooks({
      orders: {
        list: (args: (typeof reads)[number]) => {
          reads.push(args);
          return Promise.resolve({ data: [{ note: String(reads.length) }] });
        },
        create: () => Promise.resolve({ data: { note: 'saved' } }),
      },
    });
    const view = renderHook(
      (filter: string) => ({
        list: hooks.orders.useList({ query: { 'filter.note': filter } }),
        create: hooks.orders.useCreate(),
      }),
      { initialProps: 'old' },
    );
    try {
      await waitFor(() => expect(view.result.current.list.data?.data[0]?.note).toBe('1'));
      view.rerender('current');
      await waitFor(() => expect(reads[0]?.signal.aborted).toBe(true));
      await act(async () => {
        await view.result.current.create.run({ input: { note: 'current' } });
      });
      await waitFor(() => expect(view.result.current.list.data?.data[0]?.note).toBe('3'));
      expect(reads.at(-1)?.query).toEqual({ 'filter.note': 'current' });
    } finally {
      view.unmount();
    }
    expect(reads.at(-1)?.signal.aborted).toBe(true);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}, 30000);
