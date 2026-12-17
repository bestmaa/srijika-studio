import { basename } from 'node:path';
import * as vscode from 'vscode';
import { backendProblems, pythonTypeProblems } from './backend-diagnostics';
import { plainPython, pythonChecker } from './backend-python';
import {
  backendProjects,
  ignored,
  inside,
  markers,
  projectForFile,
  type BackendProject,
} from './backend-workspace';

const exclude = '**/{' + [...ignored].join(',') + '}/**';
const include = '**/{' + [...markers].join(',') + '}';
const source = /\.(?:rs|go|pyi?|[cm]?[jt]sx?|json|toml|mod|work|lock|sql)$/iu;

async function discover(output: vscode.OutputChannel) {
  const folders = (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file');
  const projects = new Map<string, BackendProject>();
  for (const folder of folders.sort((a, b) => a.uri.fsPath.length - b.uri.fsPath.length)) {
    try {
      const paths = await vscode.workspace.findFiles(
        new vscode.RelativePattern(folder, include),
        exclude,
        2049,
      );
      if (paths.length > 2048)
        throw new Error('Open a smaller workspace with at most 2048 backend markers.');
      const rows = await backendProjects(
        folder.uri.fsPath,
        paths.map((u) => u.fsPath),
        (text) => output.appendLine(text),
      );
      if (!paths.length) {
        const project = await plainPython(folder);
        if (project) rows.push(project);
      }
      for (const item of rows) if (!projects.has(item.root)) projects.set(item.root, item);
    } catch (error) {
      output.appendLine('Backend discovery failed: ' + String(error));
    }
  }
  return [...projects.values()];
}

function hasEdits(p: BackendProject) {
  return vscode.workspace.textDocuments.some(
    (d) =>
      d.isDirty &&
      d.uri.scheme === 'file' &&
      source.test(d.uri.fsPath) &&
      inside(p.directory, d.uri.fsPath),
  );
}

function monitor(project: BackendProject, output: vscode.OutputChannel, selected = false) {
  const collection = vscode.languages.createDiagnosticCollection();
  let typing = Promise.resolve();
  let revision = 0;
  let timer: NodeJS.Timeout | undefined;
  function invalidate() {
    revision++;
    clearTimeout(timer);
    collection.clear();
  }
  async function publish(current: number) {
    try {
      if (project.error) throw new Error(project.error);
      if (project.targets && !selected) {
        const note = new vscode.Diagnostic(
          new vscode.Range(0, 0, 0, 1),
          'Multiple backend targets. Run Srijika: Explore Backend Connections to choose one.',
          vscode.DiagnosticSeverity.Information,
        );
        note.source = 'Srijika Backend';
        collection.set(vscode.Uri.file(project.marker), [note]);
        return;
      }
      const problems = await backendProblems(
        project.root,
        project.target,
        project.mode,
        project.marker,
      );
      if (current !== revision || hasEdits(project)) return;
      for (const [file, entries] of problems) {
        if (inside(project.directory, file)) collection.set(vscode.Uri.file(file), entries);
      }
      if (project.target !== 'python') return;
      const checker = pythonChecker();
      if (!checker) return;
      const valid = () => current === revision && !hasEdits(project) && pythonChecker() === checker;
      const check = async () => {
        if (!valid()) return;
        const types = await pythonTypeProblems(project.root, project.marker, checker);
        if (!valid()) return;
        for (const [file, entries] of types) {
          if (inside(project.directory, file))
            collection.set(vscode.Uri.file(file), [...(problems.get(file) ?? []), ...entries]);
        }
      };
      typing = typing.then(check, check);
      await typing;
    } catch (error) {
      if (current !== revision || hasEdits(project)) return;
      const message = error instanceof Error ? error.message : String(error);
      output.appendLine('Backend inspection failed: ' + message);
      const problem = new vscode.Diagnostic(
        new vscode.Range(0, 0, 0, 1),
        message,
        vscode.DiagnosticSeverity.Error,
      );
      problem.source = 'Srijika Backend';
      collection.set(vscode.Uri.file(project.marker), [problem]);
    }
  }
  function refresh() {
    invalidate();
    const current = revision;
    if (!hasEdits(project)) timer = setTimeout(() => void publish(current), 120);
  }
  refresh();
  return {
    project,
    refresh,
    version: () => revision,
    dispose() {
      invalidate();
      collection.dispose();
    },
  };
}

export function backendController(output: vscode.OutputChannel) {
  const watches = new Map<string, ReturnType<typeof monitor>>();
  let revision = 0,
    closed = false;
  let timer: NodeJS.Timeout | undefined;
  let pending: Promise<void> | undefined;
  async function rescan(current: number) {
    const projects = await discover(output);
    if (current !== revision || closed) return;
    for (const item of watches.values()) item.dispose();
    watches.clear();
    for (const project of projects) watches.set(project.root, monitor(project, output));
  }
  function scan() {
    clearTimeout(timer);
    timer = undefined;
    const current = ++revision;
    pending = rescan(current);
    return pending;
  }
  function schedule() {
    if (closed) return;
    revision++;
    for (const watch of watches.values()) watch.dispose();
    watches.clear();
    clearTimeout(timer);
    timer = setTimeout(() => void scan(), 150);
  }
  function changed(uri: vscode.Uri, structure = false) {
    if (closed || uri.scheme !== 'file') return;
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (!folder || !inside(folder.uri.fsPath, uri.fsPath)) return;
    const file = uri.fsPath;
    if (markers.has(basename(file))) return schedule();
    if (
      structure &&
      file.endsWith('.py') &&
      (![...watches.values()].some((w) => inside(w.project.directory, file)) ||
        [...watches.values()].some((w) => w.project.marker === file))
    )
      return schedule();
    if (
      structure &&
      (!basename(file).includes('.') || [...watches.keys()].some((root) => inside(file, root)))
    )
      return schedule();
    if (source.test(file))
      for (const watch of watches.values()) {
        if (inside(watch.project.directory, file)) watch.refresh();
      }
  }
  const watcher = vscode.workspace.createFileSystemWatcher('**/*');
  const editing = new Set(
    vscode.workspace.textDocuments.filter((d) => d.isDirty).map((d) => d.uri.toString()),
  );
  const events = [
    watcher,
    watcher.onDidCreate((uri) => changed(uri, true)),
    watcher.onDidDelete((uri) => changed(uri, true)),
    watcher.onDidChange((uri) => changed(uri)),
    vscode.workspace.onDidChangeWorkspaceFolders(schedule),
    vscode.workspace.onDidRenameFiles(({ files }) => {
      for (const { oldUri, newUri } of files) {
        changed(oldUri, true);
        changed(newUri, true);
      }
    }),
    vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
      const key = document.uri.toString();
      if (document.isDirty) editing.add(key);
      else if (!editing.delete(key) && !contentChanges.length) return;
      changed(document.uri);
    }),
    vscode.workspace.onDidSaveTextDocument((document) => changed(document.uri)),
    vscode.workspace.onDidCloseTextDocument((document) => {
      if (editing.delete(document.uri.toString())) changed(document.uri);
    }),
  ];
  function refreshPython() {
    for (const watch of watches.values()) if (watch.project.target === 'python') watch.refresh();
  }
  if (vscode.workspace.onDidChangeConfiguration)
    events.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('srijika.pythonChecker')) refreshPython();
      }),
    );
  if (vscode.workspace.onDidGrantWorkspaceTrust)
    events.push(vscode.workspace.onDidGrantWorkspaceTrust(refreshPython));
  void scan();
  async function select() {
    if (!watches.size) await (timer ? scan() : pending);
    const projects = [...watches.values()].map((w) => w.project);
    if (!projects.length)
      throw new Error(
        'Open a Python folder, backend workspace, API folder or marked architecture project.',
      );
    const active = vscode.window.activeTextEditor?.document.uri;
    const current = active?.scheme === 'file' ? projectForFile(projects, active.fsPath) : undefined;
    let picked =
      current ??
      (projects.length === 1
        ? projects[0]
        : (
            await vscode.window.showQuickPick(
              projects.map((p) => ({
                label: basename(p.directory),
                description: (p.targets?.join(', ') ?? p.target) + ' · ' + p.mode,
                detail: p.root,
                project: p,
              })),
              { title: 'Select a backend project', matchOnDescription: true, matchOnDetail: true },
            )
          )?.project);
    if (!picked) return;
    if (picked.error) throw new Error(picked.error);
    let watch = watches.get(picked.root);
    if (!watch || watch.project !== picked)
      throw new Error('Workspace changed. Select the project again.');
    if (hasEdits(picked))
      throw new Error('Save your backend changes before inspecting this project.');
    if (picked.targets) {
      const choice = await vscode.window.showQuickPick(
        picked.targets.map((target) => ({ label: target, target })),
        { title: 'Select a backend target', placeHolder: picked.root },
      );
      if (!choice) return;
      if (watch !== watches.get(picked.root) || hasEdits(picked))
        throw new Error('Workspace changed. Select the project again.');
      watch.dispose();
      picked = { ...picked, target: choice.target };
      watch = monitor(picked, output, true);
      watches.set(picked.root, watch);
    }
    const activeWatch = watch,
      selectedProject = picked;
    let start = watch.version();
    function refresh() {
      if (closed || !watch || !picked || watches.get(picked.root) !== watch || hasEdits(picked))
        return false;
      start = watch.version();
      return true;
    }
    const isCurrent = () => activeWatch.version() === start && !hasEdits(selectedProject);
    return {
      ...picked,
      standalone: picked.directory === picked.root,
      architectureOnly: picked.mode === 'architecture-only',
      isCurrent,
      refresh,
    };
  }
  return {
    select,
    dispose() {
      closed = true;
      revision++;
      clearTimeout(timer);
      for (const item of events) item.dispose();
      for (const watch of watches.values()) watch.dispose();
      watches.clear();
    },
  };
}
