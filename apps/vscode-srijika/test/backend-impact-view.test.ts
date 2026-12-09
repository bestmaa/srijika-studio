import { mkdtemp, realpath, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, vi } from 'vitest';
import { createServiceWorkspace } from '@srijika/developer-engine';
import { openBackendImpact } from '../src/backend-impact-view';

const editor = vi.hoisted(() => ({
  root: '',
  pick: vi.fn(),
  show: vi.fn(),
  open: vi.fn((uri: unknown) => uri),
  webview: { html: '' },
}));
vi.mock('vscode', () => ({
  workspace: {
    get workspaceFolders() {
      return [{ uri: { fsPath: editor.root } }];
    },
    openTextDocument: editor.open,
  },
  window: {
    showQuickPick: editor.pick,
    showTextDocument: editor.show,
    createWebviewPanel: () => ({ webview: editor.webview }),
  },
  Position: class {
    constructor(
      public line: number,
      public character: number,
    ) {}
  },
  Range: class {
    constructor(
      public start: unknown,
      public end: unknown,
    ) {}
  },
  Uri: { file: (fsPath: string) => ({ fsPath }) },
  ViewColumn: { Beside: 2 },
}));
type Choice = { node?: { id: string }; action?: string; label: string; detail?: string };
it('traces a field to its dashboard, opens the source and refreshes after a rename', async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'srijika-editor-')));
  editor.root = join(temp, 'shop');
  try {
    await createServiceWorkspace(editor.root, 'pglite', ['seller']);
    editor.pick
      .mockImplementationOnce((c: Choice[]) => c.find((p) => p.node?.id === 'orders/field/note'))
      .mockImplementationOnce((c: Choice[]) =>
        c.find((p) => p.node?.id === 'screen/seller/apps/seller/app/page.jsx'),
      )
      .mockImplementationOnce((c: Choice[]) => c.find((p) => p.action === 'source'));
    await openBackendImpact();
    expect(editor.open).toHaveBeenCalledWith({
      fsPath: join(editor.root, 'apps/seller/app/page.jsx'),
    });
    const opened = editor.show.mock.calls[0]?.[1] as { selection: { start: { line: number } } };
    expect(opened.selection.start.line).toBe(4);
    const file = join(editor.root, 'apps/api/src/features/orders/orders.resource.ts');
    editor.pick
      .mockImplementationOnce((c: Choice[]) => c.find((p) => p.node?.id === 'orders/field/note'))
      .mockImplementationOnce(async (c: Choice[]) => {
        await writeFile(file, (await readFile(file, 'utf8')).replace('note:', 'status:'));
        return c.find((p) => p.action === 'refresh');
      })
      .mockImplementationOnce((c: Choice[]) => c.find((p) => p.node?.id === 'orders/field/status'))
      .mockImplementationOnce((c: Choice[]) => c.find((p) => p.action === 'diagram'));
    await openBackendImpact();
    expect(editor.webview.html).toContain('<h1>status</h1>');
    expect(editor.webview.html).toContain('Calls typed client method');
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
