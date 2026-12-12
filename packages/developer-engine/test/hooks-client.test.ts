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
  const hooks=createHooks(createClient({baseUrl:'http://localhost'}));
  hooks.orders.useRead({id:'sample'});
  hooks.orders.useList({query:{limit:1}});
  hooks.orders.useCancel().run({id:'sample',input:{}});
  // @ts-expect-error operation is disabled
  hooks.orders.useDelete();`,
    );
    const program = ts.createProgram([fixture], {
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
      createHooks: (client: unknown) => Hooks;
    };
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
