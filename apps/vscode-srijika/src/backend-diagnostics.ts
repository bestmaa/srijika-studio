import { basename, dirname, join, relative, sep } from 'node:path';
import * as vscode from 'vscode';
import { inspectBackend, SrijikaProjectFileSystem } from '@srijika/developer-engine';
import { sourceSpanToRange } from './diagnostic-model';

import { browserProblems } from './check-profile';
const ignored = new Set([
  'node_modules',
  '.git',
  '.srijika',
  '.next',
  '.turbo',
  'dist',
  'build',
  'target',
  'coverage',
  'release-bundles',
]);
const exclude = '**/{' + [...ignored].join(',') + '}/**';

export async function backendProblems(root: string) {
  const problems = new Map<string, vscode.Diagnostic[]>();
  const files = await SrijikaProjectFileSystem.open(root);
  const sources = new Map<string, string>();
  for (const item of (await inspectBackend(root)).diagnostics) {
    let source = sources.get(item.file);
    if (source === undefined) {
      source = item.end ? (await files.readText(item.file, 256 * 1024)).source : '';
      sources.set(item.file, source);
    }
    const { start, end } = sourceSpanToRange(source, item);
    const diagnostic = new vscode.Diagnostic(
      new vscode.Range(start.line, start.character, end.line, end.character),
      item.message,
      vscode.DiagnosticSeverity.Error,
    );
    diagnostic.source = 'Srijika Backend';
    diagnostic.code = item.code;
    const path = join(root, item.file);
    const entries = problems.get(path) ?? [];
    entries.push(diagnostic);
    problems.set(path, entries);
  }
  return problems;
}

function watchBackend(
  root: string,
  output: vscode.OutputChannel,
  marker: string,
): vscode.Disposable {
  const browser = marker === 'srijika.browser.json';
  const label = browser ? 'Browser' : 'Backend';
  const collection = vscode.languages.createDiagnosticCollection();
  const watcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(
      root,
      browser ? '**/*' : '{src,src/**,srijika.gateways.json,gateways,gateways/**}',
    ),
  );
  let revision = 0;
  let timer: NodeJS.Timeout | undefined;
  const refresh = async (current: number) => {
    try {
      const problems = await (browser ? browserProblems : backendProblems)(root);
      if (revision !== current) return;
      collection.clear();
      for (const [file, diagnostics] of problems)
        collection.set(vscode.Uri.file(file), diagnostics);
    } catch (error) {
      if (revision !== current) return;
      collection.clear();
      const message = error instanceof Error ? error.message : String(error);
      output.appendLine(label + ' inspection failed: ' + message);
      const problem = new vscode.Diagnostic(
        new vscode.Range(0, 0, 0, 0),
        message,
        vscode.DiagnosticSeverity.Error,
      );
      problem.source = 'Srijika ' + label;
      collection.set(vscode.Uri.file(join(root, marker)), [problem]);
    }
  };
  const schedule = (uri?: vscode.Uri) => {
    if (
      uri &&
      relative(root, uri.fsPath)
        .split(sep)
        .some((segment) => ignored.has(segment))
    )
      return;
    const current = ++revision;
    clearTimeout(timer);
    timer = setTimeout(() => void refresh(current), 150);
  };
  watcher.onDidChange(schedule);
  watcher.onDidCreate(schedule);
  watcher.onDidDelete(schedule);
  schedule();
  return {
    dispose() {
      revision++;
      clearTimeout(timer);
      watcher.dispose();
      collection.dispose();
    },
  };
}

export function registerBackendDiagnostics(
  output: vscode.OutputChannel,
  marker = 'srijika.database.json',
): vscode.Disposable {
  const roots = new Map<string, vscode.Disposable>();
  const markers = vscode.workspace.createFileSystemWatcher('**/*', false, true, false);
  let timer: NodeJS.Timeout | undefined;
  let disposed = false;
  let revision = 0;
  const discover = async () => {
    const current = ++revision;
    try {
      const found = new Set<string>();
      for (const folder of vscode.workspace.workspaceFolders ?? []) {
        if (folder.uri.scheme !== 'file') continue;
        const files = await vscode.workspace.findFiles(
          new vscode.RelativePattern(folder, '**/' + marker),
          exclude,
        );
        const workspace = await SrijikaProjectFileSystem.open(folder.uri.fsPath);
        for (const uri of files) {
          const path = relative(folder.uri.fsPath, uri.fsPath).split('\\').join('/');
          try {
            await workspace.inspectRegularFile(path);
            found.add(dirname(uri.fsPath));
          } catch (error) {
            output.appendLine('Skipping ' + marker + ': ' + String(error));
          }
        }
      }
      if (current !== revision) return;
      for (const [root, monitor] of roots) {
        if (found.has(root)) continue;
        monitor.dispose();
        roots.delete(root);
      }
      for (const root of found)
        if (!roots.has(root)) roots.set(root, watchBackend(root, output, marker));
    } catch (error) {
      if (current === revision) output.appendLine(marker + ' discovery failed: ' + String(error));
    }
  };
  const folders = vscode.workspace.onDidChangeWorkspaceFolders(discover);
  const rescan = () => {
    if (disposed) return;
    revision++;
    clearTimeout(timer);
    timer = setTimeout(() => void discover(), 150);
  };
  markers.onDidCreate(async (uri) => {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (
      !folder ||
      relative(folder.uri.fsPath, uri.fsPath)
        .split(sep)
        .some((part) => ignored.has(part))
    )
      return;
    if (basename(uri.fsPath) === marker) return rescan();
    try {
      if ((await vscode.workspace.fs.stat(uri)).type === vscode.FileType.Directory) rescan();
    } catch {
      // A directory may already have moved again before its creation event is processed.
    }
  });
  markers.onDidDelete((uri) => {
    if (
      basename(uri.fsPath) === marker ||
      [...roots.keys()].some((root) => root === uri.fsPath || root.startsWith(uri.fsPath + sep))
    )
      rescan();
  });
  void discover();
  return {
    dispose() {
      revision++;
      disposed = true;
      clearTimeout(timer);
      markers.dispose();
      folders.dispose();
      for (const monitor of roots.values()) monitor.dispose();
      roots.clear();
    },
  };
}
