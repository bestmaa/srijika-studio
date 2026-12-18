import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as vscode from 'vscode';
import { expect, it, vi, onTestFinished } from 'vitest';
import { workspaceChoice } from '@srijika/developer-engine';
import { backendController } from '../src/backend-controller';
import { backendProjects, inside } from '../src/backend-workspace';
import { backendProblems, pythonTypeProblems } from '../src/backend-diagnostics';

const state = vi.hoisted(() => ({
  roots: [] as string[],
  files: [] as string[],
  active: '',
  checker: '',
  trusted: false,
  dirty: new Set<string>(),
  diagnostics: new Map<string, readonly vscode.Diagnostic[]>(),
  events: new Map<string, (event: unknown) => void>(),
  pick: vi.fn(),
}));
vi.mock('../src/backend-diagnostics', () => ({
  backendProblems: vi.fn(),
  pythonTypeProblems: vi.fn(),
}));
vi.mock('vscode', async (original) => {
  const api = await original<typeof vscode>();
  const listen = (key: string) => (listener: (event: unknown) => void) => {
    state.events.set(key, listener);
    return { dispose: () => state.events.delete(key) };
  };
  const uri = (path: string) => ({ fsPath: path, scheme: 'file', toString: () => path });
  return {
    ...api,
    window: {
      get activeTextEditor() {
        return { document: { uri: uri(state.active) } };
      },
      showQuickPick: state.pick,
    },
    workspace: {
      get isTrusted() {
        return state.trusted;
      },
      onDidGrantWorkspaceTrust: listen('trust'),
      onDidChangeConfiguration: listen('configuration'),
      getConfiguration: () => ({ inspect: () => ({ globalValue: state.checker }) }),
      get workspaceFolders() {
        return state.roots.map((root) => ({ uri: uri(root) }));
      },
      get textDocuments() {
        return [...state.dirty].map((path) => ({ uri: uri(path), isDirty: true }));
      },
      getWorkspaceFolder: ({ fsPath }: vscode.Uri) => ({
        uri: uri(state.roots.find((root) => inside(root, fsPath))!),
      }),
      findFiles: ({ base, pattern }: { base: vscode.WorkspaceFolder; pattern: string }) =>
        state.files
          .filter(
            (file) =>
              inside(base.uri.fsPath, file) && file.endsWith('.py') === pattern.endsWith('*.py'),
          )
          .map(uri),
      createFileSystemWatcher: () => ({
        onDidChange: listen('changed'),
        onDidDelete: listen('remove'),
        onDidCreate: listen('create'),
        dispose() {},
      }),
      onDidChangeWorkspaceFolders: listen('folders'),
      onDidRenameFiles: listen('rename'),
      onDidChangeTextDocument: listen('edit'),
      onDidCloseTextDocument: listen('close'),
      onDidSaveTextDocument: listen('save'),
    },
    languages: {
      createDiagnosticCollection: () => {
        const owned = new Set<string>();
        const clear = () => {
          for (const file of owned) state.diagnostics.delete(file);
          owned.clear();
        };
        return {
          clear,
          dispose: clear,
          set: ({ fsPath }: vscode.Uri, entries: readonly vscode.Diagnostic[]) => {
            owned.add(fsPath);
            state.diagnostics.set(fsPath, entries);
          },
        };
      },
    },
  };
});

async function project() {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'editor-targets-')));
  onTestFinished(() => rm(parent, { recursive: true, force: true }));
  return parent;
}

async function save(path: string, data: unknown) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(data));
  return path;
}

it('uses the nested service choice once and preserves its API path for a dashboard selection', async () => {
  const parent = await project(),
    root = join(parent, 'one'),
    api = join(root, 'apps', 'catalog');
  const workspace = await save(join(root, 'srijika.workspace.json'), {
    version: 2,
    packageManager: 'pnpm',
    apps: [{ id: 'catalog', kind: 'api', root: 'apps/catalog', host: 'localhost', mount: '/api' }],
  });
  const bindings = await save(join(api, 'srijika.bindings.json'), {
    targets: { go: {}, rust: {} },
  });
  const choice = await save(
    join(root, 'srijika.backend.json'),
    workspaceChoice({ target: 'rust', mode: 'hybrid' }),
  );
  const paths = [
    bindings,
    choice,
    workspace,
    join(parent, '..', 'srijika.database.json'),
    join(parent, 'target', 'srijika.go.json'),
  ];
  const log = vi.fn();
  const entries = await backendProjects(parent, paths, log);
  expect(entries).toEqual([
    {
      workspaceRoot: parent,
      directory: root,
      root: api,
      mode: 'hybrid',
      target: 'rust',
      marker: choice,
    },
  ]);
  expect(log).not.toHaveBeenCalled();
  const ambiguous = await backendProjects(parent, [bindings], log);
  expect(ambiguous[0]?.targets).toEqual(['go', 'rust']);
  await save(bindings, { targets: { go: {} } });
  expect((await backendProjects(parent, [workspace, bindings], log))[0]).toMatchObject({
    target: 'go',
    root: api,
  });
});

it('invalidates delayed results on edits and renames, and keeps the other folder active', async () => {
  const parent = await project(),
    rs = join(parent, 'first'),
    go = join(parent, 'second'),
    ts = join(parent, 'last');
  state.roots = [rs, go, ts];
  state.files = await Promise.all([
    save(join(rs, 'srijika.rust.json'), { version: 1 }),
    save(join(go, 'srijika.bindings.json'), { targets: { go: {} } }),
    save(join(ts, 'srijika.database.json'), {}),
  ]);
  const old = join(go, 'src', 'first.go'),
    next = join(go, 'src', 'next.go');
  state.active = old;
  await save(old, {});
  const diagnostic = new vscode.Diagnostic(new vscode.Range(28, 0, 28, 1), 'Line limit');
  let complete: (value: Map<string, vscode.Diagnostic[]>) => void = () => {};
  const slow = new Promise<Map<string, vscode.Diagnostic[]>>((resolve) => {
    complete = resolve;
  });
  let saved = old;
  const inspect = vi.mocked(backendProblems);
  inspect.mockImplementation(async (root) =>
    root === go
      ? saved === old
        ? slow
        : new Map([[saved, [diagnostic]]])
      : new Map([[join(root, 'src', 'file'), [diagnostic]]]),
  );
  const controller = backendController({ appendLine: vi.fn() } as unknown as vscode.OutputChannel);
  onTestFinished(() => controller.dispose());
  const initial = await controller.select();
  expect(initial).toMatchObject({ target: 'go', root: go, architectureOnly: false });
  expect(state.pick).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(inspect).toHaveBeenCalledTimes(3));
  const uri = { fsPath: old, scheme: 'file', toString: () => old };
  state.dirty.add(old);
  state.events.get('edit')!({ document: { uri, isDirty: true }, contentChanges: [{}] });
  expect(initial?.isCurrent()).toBe(false);
  expect(initial?.refresh()).toBe(false);
  await expect(controller.select()).rejects.toThrow('Save');
  complete(new Map([[old, [diagnostic]]]));
  await new Promise((resolve) => setImmediate(resolve));
  expect(state.diagnostics.has(old)).toBe(false);
  state.active = join(rs, 'src', 'main.rs');
  expect(await controller.select()).toMatchObject({
    root: rs,
    target: 'rust',
    architectureOnly: true,
  });
  expect(state.diagnostics.has(join(rs, 'src', 'file'))).toBe(true);
  state.dirty.clear();
  state.events.get('save')!({ uri });
  saved = next;
  await rename(old, next);
  state.events.get('rename')!({ files: [{ oldUri: uri, newUri: { ...uri, fsPath: next } }] });
  await vi.waitFor(() => expect(state.diagnostics.get(next)).toEqual([diagnostic]));
  expect(state.diagnostics.has(old)).toBe(false);
  state.active = parent;
  state.pick.mockImplementationOnce((choices: { detail: string }[]) =>
    choices.find((c) => c.detail === ts),
  );
  expect(await controller.select()).toMatchObject({ root: ts, target: 'typescript' });
  expect(initial?.refresh()).toBe(true);
  expect(initial?.isCurrent()).toBe(true);
  state.roots = [rs, ts];
  state.events.get('folders')!({});
  expect(initial?.refresh()).toBe(false);
  expect(state.diagnostics.has(next)).toBe(false);
  state.active = join(ts, 'src', 'orders.ts');
  expect(await controller.select()).toMatchObject({ root: ts, target: 'typescript' });
});

it('requires an explicit choice for a mixed binding registry and has no implicit target on cancel', async () => {
  const root = await project();
  state.files = [
    await save(join(root, 'srijika.bindings.json'), {
      targets: { typescript: {}, rust: {}, go: {} },
    }),
  ];
  state.roots = [root];
  state.active = join(root, 'src', 'orders.ts');
  const inspect = vi.mocked(backendProblems).mockReset().mockResolvedValue(new Map());
  const controller = backendController({ appendLine: vi.fn() } as unknown as vscode.OutputChannel);
  onTestFinished(() => controller.dispose());
  state.pick
    .mockResolvedValueOnce(undefined)
    .mockImplementationOnce((items: { label: string }[]) => items.find((i) => i.label === 'rust'));
  expect(await controller.select()).toBeUndefined();
  expect(inspect).not.toHaveBeenCalled();
  expect(await controller.select()).toMatchObject({ target: 'rust', root });
  await vi.waitFor(() =>
    expect(inspect).toHaveBeenCalledWith(root, 'rust', 'managed', state.files[0]),
  );
});

it('discovers a plain Python folder, invalidates its stale diagnostics and rechecks on save', async () => {
  const root = await project();
  const path = join(root, 'worker.py');
  await writeFile(path, 'pass\n');
  state.roots = [root];
  state.files = [path];
  state.active = path;
  state.dirty.clear();
  const inspect = vi.mocked(backendProblems);
  const finding = new vscode.Diagnostic(new vscode.Range(0, 0, 0, 4), 'saved check');
  inspect.mockResolvedValue(new Map([[path, [finding]]]));
  const controller = backendController({ appendLine: vi.fn() } as unknown as vscode.OutputChannel);
  onTestFinished(() => controller.dispose());
  const current = await controller.select();
  expect(current).toMatchObject({ target: 'python', root, architectureOnly: true });
  await vi.waitFor(() => expect(state.diagnostics.get(path)).toEqual([finding]));
  const uri = { fsPath: path, scheme: 'file', toString: () => path };
  state.dirty.add(path);
  state.events.get('edit')!({ document: { uri, isDirty: true }, contentChanges: [{}] });
  expect(current?.isCurrent()).toBe(false);
  expect(state.diagnostics.has(path)).toBe(false);
  const initial = inspect.mock.calls.length;
  inspect.mockResolvedValue(new Map());
  state.dirty.delete(path);
  state.events.get('save')!({ uri });
  await vi.waitFor(() => expect(inspect.mock.calls.length).toBeGreaterThan(initial));
  expect(state.diagnostics.has(path)).toBe(false);
});

it('keeps ownership diagnostics current while optional Python results are pending', async () => {
  const root = await project();
  const marker = await save(join(root, 'srijika.python.json'), { version: 1 });
  const path = join(root, 'app.py');
  await writeFile(path, 'x = 1\n');
  state.roots = [root];
  state.files = [marker];
  state.active = path;
  state.checker = join(root, 'checker');
  state.trusted = false;
  state.dirty.clear();
  const issue = new vscode.Diagnostic(new vscode.Range(0, 0, 0, 1), 'ownership');
  vi.mocked(backendProblems).mockResolvedValue(new Map([[path, [issue]]]));
  let finish: (result: Map<string, vscode.Diagnostic[]>) => void = () => {};
  const pending = new Promise<Map<string, vscode.Diagnostic[]>>((done) => {
    finish = done;
  });
  const check = vi.mocked(pythonTypeProblems).mockReturnValueOnce(pending);
  const controller = backendController({ appendLine: vi.fn() } as unknown as vscode.OutputChannel);
  onTestFinished(() => {
    controller.dispose();
    state.trusted = false;
    state.checker = '';
  });
  await vi.waitFor(() => expect(state.diagnostics.get(path)).toEqual([issue]));
  expect(check).not.toHaveBeenCalled();
  state.trusted = true;
  state.events.get('trust')!({});
  await vi.waitFor(() => expect(check).toHaveBeenCalledWith(root, marker, state.checker));
  expect(state.diagnostics.get(path)).toEqual([issue]);
  state.checker = '';
  state.events.get('configuration')!({ affectsConfiguration: () => true });
  finish(new Map([[path, [new vscode.Diagnostic(new vscode.Range(0, 0, 0, 1), 'stale')]]]));
  await vi.waitFor(() => expect(state.diagnostics.get(path)).toEqual([issue]));
  expect(check).toHaveBeenCalledTimes(1);
});
