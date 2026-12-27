import { join, sep } from 'node:path';
import * as vscode from 'vscode';
import { SrijikaProjectFileSystem } from '@srijika/developer-engine';
import { selectFolder } from './check-profile';
import { budgetFile, inspectPerformance, traceFile } from './performance-cli';
import { diagnosticLimit, performanceSummary, type Finding } from './performance-report';

const source = 'Srijika Performance';
const pathKey = (path: string) => (process.platform === 'win32' ? path.toLowerCase() : path);
const dirty = (path: string) =>
  vscode.workspace.textDocuments.some(
    (document) => document.isDirty && pathKey(document.uri.fsPath) === pathKey(path),
  );

async function checkInputs(fs: SrijikaProjectFileSystem) {
  for (const file of [traceFile, budgetFile]) {
    if (dirty(fs.resolve(file)))
      throw new Error('Save ' + file + ' before inspecting performance.');
    const stat = await fs.inspectRegularFile(file).catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (!stat) {
      if (file === budgetFile) continue;
      throw new Error(
        'Save srijika.trace.json in the selected workspace folder and run Inspect Performance again.',
      );
    }
    if (stat.nlink !== 1 || stat.size > 2 * 1024 * 1024)
      throw new Error(file + ' must be a regular file of at most 2 MiB without hard links.');
  }
}

async function problems(fs: SrijikaProjectFileSystem, findings: Finding[], signal: AbortSignal) {
  const entries = new Map<string, vscode.Diagnostic[]>();
  const available = new Map<string, boolean>();
  for (const item of findings) {
    if (signal.aborted) break;
    let path = fs.resolve(traceFile);
    let line = 0;
    let note = '';
    if (item.file && item.line) {
      const file = fs.resolve(item.file);
      if (!available.has(file)) {
        const stat = await fs.inspectRegularFile(item.file).catch(() => undefined);
        available.set(file, stat?.nlink === 1 && !dirty(file));
      }
      if (available.get(file)) {
        path = file;
        line = item.line - 1;
      } else
        note = ' Source unavailable or unsaved. Check ' + item.file + ' at line ' + item.line + '.';
    }
    const message =
      item.operation +
      ' [' +
      item.phase +
      '] ' +
      item.message +
      (item.count > 1 ? ' This affected ' + item.count + ' samples.' : '') +
      note;
    const diagnostic = new vscode.Diagnostic(
      new vscode.Range(line, 0, line, 1),
      message,
      vscode.DiagnosticSeverity.Warning,
    );
    diagnostic.source = source;
    diagnostic.code = item.code;
    const list = entries.get(path) ?? [];
    list.push(diagnostic);
    entries.set(path, list);
  }
  return entries;
}

export function registerPerformance(): vscode.Disposable {
  const collection = vscode.languages.createDiagnosticCollection('srijika-performance');
  const output = vscode.window.createOutputChannel(source);
  const tracked = new Set<string>();
  let active: AbortController | undefined;
  let watcher: vscode.FileSystemWatcher | undefined;
  let pendingEdits: { prefix: string; files: Set<string> } | undefined;

  function clear() {
    active?.abort();
    active = undefined;
    watcher?.dispose();
    watcher = undefined;
    pendingEdits = undefined;
    tracked.clear();
    collection.clear();
    output.clear();
  }

  function stale() {
    clear();
    output.appendLine('Measurements or source changed. Run Inspect Performance again.');
  }

  function invalidate(uri: vscode.Uri) {
    const path = pathKey(uri.fsPath);
    if (tracked.has(path)) return stale();
    if (pendingEdits && path.startsWith(pendingEdits.prefix)) pendingEdits.files.add(path);
  }

  function watch(
    folder: vscode.WorkspaceFolder,
    fs: SrijikaProjectFileSystem,
    findings: Finding[] = [],
  ) {
    const files = new Set([traceFile, budgetFile]);
    for (const item of findings) {
      if (item.file) files.add(item.file);
    }
    for (const file of files) tracked.add(pathKey(fs.resolve(file)));
    // Report validation restricts paths to literal segments without glob operators.
    const pattern = new vscode.RelativePattern(folder, '{' + [...files].join(',') + '}');
    const next = vscode.workspace.createFileSystemWatcher(pattern);
    next.onDidCreate(invalidate);
    next.onDidChange(invalidate);
    next.onDidDelete(invalidate);
    watcher?.dispose();
    watcher = next;
  }

  async function inspect() {
    clear();
    active = new AbortController();
    const { signal } = active;
    try {
      if (!vscode.workspace.isTrusted)
        throw new Error('Inspect Performance requires a trusted workspace.');
      const folder = await selectFolder();
      if (!folder || signal.aborted) return;
      if (folder.uri.authority) throw new Error('Choose a local project folder.');
      const fs = await SrijikaProjectFileSystem.open(folder.uri.fsPath);
      if (signal.aborted) return;
      watch(folder, fs);
      // Source paths are only known once the CLI returns. A saved edit is no longer dirty.
      const edits = new Set<string>();
      pendingEdits = { prefix: pathKey(join(fs.root, sep)), files: edits };
      await checkInputs(fs);
      if (signal.aborted) return;
      if (!vscode.workspace.isTrusted) return clear();
      const cli = vscode.workspace
        .getConfiguration('srijika')
        .inspect<string>('performanceCli')?.globalValue;
      const report = await inspectPerformance(fs.root, cli, signal);
      if (signal.aborted) return;
      pendingEdits = undefined;
      if (!vscode.workspace.isTrusted) return clear();
      if (
        edits.size &&
        report.findings.some(({ file }) => file && edits.has(pathKey(fs.resolve(file))))
      )
        return stale();
      const findings = report.findings.slice(0, diagnosticLimit);
      if (findings.some((item) => item.file)) watch(folder, fs, findings);
      const entries = await problems(fs, findings, signal);
      if (signal.aborted || !vscode.workspace.isTrusted) return;
      for (const [path, list] of entries) collection.set(vscode.Uri.file(path), list);
      for (const line of performanceSummary(report, folder.name)) output.appendLine(line);
      output.show(true);
    } catch (error) {
      if (signal.aborted) return;
      clear();
      const message = error instanceof Error ? error.message : 'Unable to inspect performance.';
      output.appendLine(message);
      void vscode.window.showErrorMessage(message);
    }
  }

  const subscriptions = [
    vscode.commands.registerCommand('srijika.inspectPerformance', inspect),
    vscode.workspace.onDidChangeWorkspaceFolders(clear),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('srijika.performanceCli')) clear();
    }),
    vscode.workspace.onDidSaveTextDocument((document) => invalidate(document.uri)),
    vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
      if (contentChanges.length) invalidate(document.uri);
    }),
  ];
  return {
    dispose() {
      clear();
      for (const item of subscriptions) item.dispose();
      collection.dispose();
      output.dispose();
    },
  };
}
