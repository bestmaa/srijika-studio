import { createRequire } from 'node:module';
import ts from 'typescript';
import { readFile, writeFile, mkdtemp, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { it, expect, vi } from 'vitest';
import { createServiceWorkspace } from '../../packages/developer-engine/src';
import { runWorkflow } from '../../packages/cli/src/workflow';
import { parseSrijikaArguments } from '../../packages/cli/src/arguments';

it('checks workflow drift and submits changed fields from the generated editor', async () => {
  // Keep the compiler on the server. Only the generated form needs a document.
  const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
    JSDOM: new () => { window: Window & typeof globalThis };
  };
  const { window } = new JSDOM();
  vi.stubGlobal('document', window.document);
  const { Event, HTMLInputElement } = window;
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'workflow-app-')));
  const root = join(parent, 'shop');
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const run = (...args: string[]) =>
    runWorkflow(parseSrijikaArguments(['workflow', join(root, 'apps/api'), '--json', ...args]));
  try {
    await createServiceWorkspace(root, 'sqlite', ['seller']);
    const file = join(root, 'apps/api/src/features/orders/orders.resource.ts');
    const source = await readFile(file, 'utf8');
    await writeFile(
      file,
      source.replace(
        'fields: {',
        "fields: {append:{type:'text',writable:true,required:true},available:{type:'boolean',writable:true},",
      ),
    );
    expect(await run('--verify')).toBe(1);
    const plan = JSON.parse(String(log.mock.lastCall?.[0])) as {
      planId: string;
      directory: string;
    };
    expect(await run('--apply', plan.planId)).toBe(0);
    expect(await run('--verify')).toBe(0);
    expect(await run('--verify', '--headless')).toBe(1);
    const src = await readFile(join(root, 'apps/api', plan.directory, 'admin.ts'), 'utf8');
    const js = ts.transpileModule(src, {
      compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext },
    }).outputText;
    const { editor } = (await import(
      'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
    )) as {
      editor: (
        id: string,
        operation: string,
        initial: Record<string, string>,
        save: (data: unknown) => Promise<void>,
      ) => HTMLFormElement;
    };
    const save = vi.fn(async () => {});
    const form = editor('orders', 'update', { note: 'original' }, save);
    const note = form.querySelector('input[name="note"]')!;
    expect(note).toBeInstanceOf(HTMLInputElement);
    expect(form.querySelector('input[name="id"]')).toBeNull();
    expect(form.querySelector('input[name="append"]')).toBeTruthy();
    expect(form.checkValidity()).toBe(true);
    form.dispatchEvent(new Event('submit'));
    expect(save).not.toHaveBeenCalled();
    (note as HTMLInputElement).value = 'new';
    note.dispatchEvent(new Event('input'));
    form.dispatchEvent(new Event('submit'));
    await vi.waitFor(() => expect(form.querySelector('output')?.textContent).toBe('Saved.'));
    expect(save).toHaveBeenCalledWith({ note: 'new' });
    const create = editor('orders', 'create', {}, save);
    expect(create.checkValidity()).toBe(false);
    const required = create.querySelector<HTMLInputElement>('input[name="append"]')!;
    required.value = 'value';
    required.dispatchEvent(new Event('input'));
    create.dispatchEvent(new Event('submit'));
    expect(save).toHaveBeenLastCalledWith({ append: 'value' });
    expect(() => editor('orders', 'delete', {}, save)).toThrow('Unavailable');
  } finally {
    vi.unstubAllGlobals();
    window.close();
    log.mockRestore();
    await rm(parent, { recursive: true, force: true });
  }
});
