import { mkdtemp, realpath, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import * as vscode from 'vscode';
import { createServiceWorkspace, SrijikaProjectFileSystem } from '@srijika/developer-engine';
import { focusContext, previewModule, cliNotice } from '../src/project-context';
import { checks, chooseCheckProfile, browserProblems } from '../src/check-profile';

const controls = vi.hoisted(() => ({
  root: '',
  picker: vi.fn(),
  project: vi.fn(),
  update: vi.fn(),
  show: vi.fn(),
  error: vi.fn(),
  dispose: vi.fn(),
  content: { html: '' },
  run: vi.fn<(id: string) => Promise<void>>(),
  close: () => {},
}));
vi.mock('vscode', async (original) => {
  const api = await original<typeof vscode>();
  return {
    ...api,
    ConfigurationTarget: { WorkspaceFolder: 3 },
    workspace: {
      get workspaceFolders() {
        return ['other', 'shop'].map((name) => ({
          name,
          uri: { scheme: 'file', fsPath: join(controls.root, name) },
        }));
      },
      getConfiguration: controls.project,
      openTextDocument: (uri: vscode.Uri) => ({ uri }),
    },
    window: {
      showWorkspaceFolderPick: () => ({
        name: 'shop',
        uri: { scheme: 'file', fsPath: join(controls.root, 'shop') },
      }),
      showQuickPick: controls.picker,
      showTextDocument: controls.show,
      showErrorMessage: controls.error,
      createWebviewPanel: () => ({
        webview: controls.content,
        onDidDispose: (fn: () => void) => {
          controls.close = fn;
        },
      }),
    },
    commands: {
      registerCommand: (_name: string, fn: typeof controls.run) => {
        controls.run.mockImplementation(fn);
        return { dispose: controls.dispose };
      },
    },
    ViewColumn: { Beside: 2 },
  };
});
let root: string;
beforeEach(async () => {
  vi.clearAllMocks();
  controls.content.html = '';
  controls.root = await realpath(await mkdtemp(join(tmpdir(), 'editor-context-')));
  root = join(controls.root, 'shop');
});
afterEach(async () => {
  await rm(controls.root, { recursive: true, force: true });
});

it('switches named profiles for the chosen workspace folder and preserves the default', async () => {
  expect(checks(undefined)).toEqual({ code: true, visual: true });
  expect(checks('code')).toEqual({ code: true, visual: false });
  expect(checks('visual')).toEqual({ code: false, visual: true });
  controls.project.mockReturnValue({ get: () => 'all', update: controls.update });
  controls.picker.mockResolvedValueOnce({ label: 'code' });
  await chooseCheckProfile();
  expect(controls.project).toHaveBeenCalledWith('srijika', { fsPath: root, scheme: 'file' });
  expect(controls.update).toHaveBeenCalledWith('checkProfile', 'code', 3);
  await chooseCheckProfile();
  expect(controls.update).toHaveBeenCalledTimes(1);
});

function keys() {
  return Array.from(
    controls.content.html.matchAll(/href="command:srijika.context.[^?]+\?([^"]+)"/g),
    (match) => (JSON.parse(decodeURIComponent(match[1]!)) as string[])[0]!,
  );
}

it('focuses a saved source, links tests and refuses stale jumps until refreshed', async () => {
  const directory = join(root, 'src/features/orders');
  await mkdir(directory, { recursive: true });
  await writeFile(join(root, 'srijika.config.json'), '{}');
  const source = join(directory, 'Table.tsx');
  await writeFile(source, 'export const Table = 1;');
  await writeFile(join(directory, 'Table.test.ts'), "import './Table';");
  controls.picker.mockImplementationOnce((choices: { detail: string }[]) =>
    choices.find((c) => c.detail.endsWith('Table.tsx')),
  );
  await focusContext();
  expect(controls.content.html).toContain('Related tests');
  expect(controls.content.html).toContain('Selected tests · 1 file across all pages');
  const [open, refresh, focus] = keys();
  await controls.run('invalid');
  expect(controls.show).not.toHaveBeenCalled();
  await controls.run(open!);
  expect(controls.show).toHaveBeenCalledWith(
    { uri: vscode.Uri.file(source) },
    { selection: new vscode.Range(0, 0, 0, 0) },
  );
  await writeFile(source, 'export const Table = 2;');
  await controls.run(open!);
  expect(controls.error).toHaveBeenCalledWith(expect.stringContaining('Refresh'));
  expect(controls.show).toHaveBeenCalledTimes(1);
  await controls.run(refresh!);
  await controls.run(focus!);
  expect(controls.content.html).not.toContain('Change context · test');
  await controls.run(keys()[2]!);
  expect(controls.content.html).toContain('Change context · test');
  controls.close();
  expect(controls.dispose).toHaveBeenCalledTimes(1);
});

it('can cancel a module or review a plan without any writes or an installed CLI', async () => {
  await createServiceWorkspace(root, 'sqlite', ['seller']);
  const snapshot = await readdir(root, { recursive: true });
  controls.picker.mockResolvedValueOnce('auth');
  await previewModule();
  expect(controls.content.html).toBe('');
  controls.picker.mockResolvedValueOnce('auth').mockResolvedValueOnce({ ui: 'seller' });
  await previewModule();
  expect(controls.content.html).toContain('No readable local CLI');
  expect(controls.content.html).toContain('Review ID');
  expect(controls.content.html).not.toContain('<script');
  expect(await readdir(root, { recursive: true })).toEqual(snapshot);
  const cli = join(root, 'node_modules/@srijika/cli');
  const fs = await SrijikaProjectFileSystem.open(root);
  await mkdir(cli, { recursive: true });
  await writeFile(join(cli, 'package.json'), '{"name":"@srijika/cli","version":"0.9.1"}');
  expect(await cliNotice(fs)).toContain('Update it');
  await writeFile(
    join(cli, 'package.json'),
    '{"name":"@srijika/cli","srijikaCapabilities":["module-plan-v1"]}',
  );
  expect(await cliNotice(fs)).toContain('--dry-run');
});

it('locates the browser line budget in the Problems panel', async () => {
  await mkdir(join(root, 'public/src/features/light'), { recursive: true });
  await writeFile(join(root, 'srijika.browser.json'), '{"version":1}');
  await writeFile(
    join(root, 'public/index.html'),
    '<script type="module" src="./src/main.js"></script>',
  );
  await writeFile(join(root, 'public/src/main.js'), "import './features/light/bulb.js';");
  const file = join(root, 'public/src/features/light/bulb.js');
  await writeFile(
    file,
    Array.from({ length: 29 }, (_, i) => 'export const x' + i + '=1;').join('\n'),
  );
  const diagnostics = (await browserProblems(root)).get(file);
  expect(
    diagnostics?.some(
      (issue) =>
        issue.source === 'Srijika Browser' &&
        issue.range.start.line === 28 &&
        issue.range.start.character === 0,
    ),
  ).toBe(true);
});
