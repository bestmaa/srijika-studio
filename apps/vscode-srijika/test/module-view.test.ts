import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type * as vscode from 'vscode';
import { createServiceWorkspace, inspectInstalledModules } from '@srijika/developer-engine';
import { ModuleTree } from '../src/module-view';

const editor = vi.hoisted(() => ({
  directories: [] as string[],
  trusted: true,
  content: { html: '' },
  messages: vi.fn(),
  approve: vi.fn(),
  show: vi.fn(),
  command: vi.fn<(key: string) => Promise<void>>(),
}));

vi.mock('vscode', async (original) => {
  const api = await original<typeof vscode>();
  return {
    ...api,
    workspace: {
      get workspaceFolders() {
        return editor.directories.map((fsPath, index) => ({
          uri: { scheme: 'file', fsPath, toString: () => fsPath },
          name: 'Project ' + index,
          index,
        }));
      },
      get isTrusted() {
        return editor.trusted;
      },
      textDocuments: [],
      openTextDocument: (uri: unknown) => uri,
    },
    window: {
      showErrorMessage: editor.messages,
      showWarningMessage: editor.approve,
      showTextDocument: editor.show,
      createWebviewPanel: () => ({
        webview: editor.content,
        onDidDispose: () => ({ dispose() {} }),
        dispose() {},
      }),
    },
    commands: {
      registerCommand: (_name: string, run: (key: string) => Promise<void>) => {
        editor.command.mockImplementation(run);
        return { dispose() {} };
      },
    },
    TreeItem: class {
      constructor(readonly label: string) {}
    },
    TreeItemCollapsibleState: { None: 0, Collapsed: 1 },
    ThemeIcon: class {},
    EventEmitter: class {
      fire() {}
      dispose() {}
    },
    ViewColumn: { Beside: 2 },
  };
});

let parent: string;
let tree: ModuleTree;
const modules = async (root: string) =>
  (await inspectInstalledModules(root, { app: 'api' })).modules.map(({ name }) => name);
function link(label: string) {
  const entry = [...editor.content.html.matchAll(/href="command:[^?]+\?([^"]+)">([^<]+)</gu)].find(
    ([, , text]) => text === label,
  );
  return entry ? (JSON.parse(decodeURIComponent(entry[1]!)) as string[])[0] : undefined;
}

beforeEach(async () => {
  vi.clearAllMocks();
  editor.content.html = '';
  editor.trusted = true;
  parent = await realpath(await mkdtemp(join(tmpdir(), 'editor-modules-')));
  editor.directories = [join(parent, 'primary'), join(parent, 'secondary')];
  for (const root of editor.directories) await createServiceWorkspace(root, 'sqlite', []);
  tree = new ModuleTree();
});
afterEach(async () => {
  tree.dispose();
  await rm(parent, { recursive: true, force: true });
});

it('opens keyboard-discoverable local plans for the selected root and asks for fresh trusted approval', async () => {
  const manifest = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  ) as {
    contributes: { commands: { command: string }[]; walkthroughs: { id: string }[] };
  };
  expect(manifest.contributes.commands.map(({ command }) => command)).toContain(
    'srijika.installModule',
  );
  expect(manifest.contributes.walkthroughs.map(({ id }) => id)).toContain('srijika.moduleReview');
  const roots = await tree.getChildren();
  const settings = (await tree.getChildren(roots[1])).find(({ label }) => label === 'settings')!;
  expect(settings.command).toMatchObject({ command: 'srijika.installModule' });
  const second = editor.directories[1]!;
  editor.trusted = false;
  await tree.run('install', settings);
  expect(editor.content.html).toContain('Trust this workspace');
  expect(link('Approve reviewed plan')).toBeUndefined();
  expect(await modules(second)).toEqual([]);
  editor.trusted = true;
  await tree.run('install', settings);
  const declined = link('Approve reviewed plan')!;
  expect(declined).toBeTruthy();
  expect(editor.content.html).toContain('Database migration preview');
  expect(editor.content.html).not.toContain('<script');
  editor.approve.mockResolvedValueOnce(undefined);
  await editor.command(declined);
  expect(editor.content.html).toContain('Approval declined');
  await editor.command(declined);
  expect(editor.approve).toHaveBeenCalledTimes(1);
  expect(await modules(second)).toEqual([]);

  await tree.run('install', settings);
  const stale = link('Approve reviewed plan')!;
  const lock = join(second, 'apps/api/srijika.modules.json');
  await writeFile(lock, '{}');
  editor.approve.mockResolvedValueOnce('Approve');
  await editor.command(stale);
  expect(editor.messages).toHaveBeenCalledWith(
    expect.stringContaining('Invalid srijika.modules.json'),
  );
  expect(await readFile(lock, 'utf8')).toBe('{}');
  await rm(lock);

  await tree.run('install', settings);
  editor.approve.mockResolvedValueOnce('Approve');
  await editor.command(link('Approve reviewed plan')!);
  expect(await modules(second)).toContain('settings');
  expect(await modules(editor.directories[0]!)).toEqual([]);
  const installed = (await tree.getChildren(roots[1])).find(({ label }) => label === 'settings')!;
  await tree.run('inspect', installed);
  const source = 'apps/api/src/shared/modules/settings/index.ts';
  await editor.command(link(source)!);
  expect(editor.show).toHaveBeenCalledWith(
    expect.objectContaining({ fsPath: join(second, source) }),
    { selection: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } },
  );
});
