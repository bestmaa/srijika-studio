import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import * as vscode from 'vscode';
import {
  inspectBackend,
  inspectBackendArchitecture,
  inspectPythonTypes,
  productFindings,
  SrijikaProjectFileSystem,
  type BackendDiagnostic,
  type BackendTarget,
  type WorkspaceChoice,
} from '@srijika/developer-engine';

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

export type BackendMode = WorkspaceChoice['mode'];

function issue(file: string, code: string, message: string): BackendDiagnostic {
  return { file, line: 1, column: 1, start: 0, end: 0, code, message };
}

async function diagnostics(root: string, target: BackendTarget, mode: BackendMode, marker: string) {
  if (target !== 'go' && target !== 'rust' && target !== 'typescript' && target !== 'python')
    return [
      issue(
        marker,
        'backend/unsupported',
        'No bundled analyzer for this target. Select TypeScript, Rust, Go or Python. These checks run without a server or compiler toolchain.',
      ),
    ];
  const checks: Promise<{ diagnostics: BackendDiagnostic[] }>[] = [];
  if (mode !== 'architecture-only') checks.push(inspectBackend(root, target));
  if (mode === 'architecture-only' || target !== 'typescript')
    checks.push(inspectBackendArchitecture(root, target));
  // Preserve the binding diagnostics even when a native manifest is incomplete.
  const results = await Promise.allSettled(checks);
  return results.flatMap((result) => {
    if (result.status === 'fulfilled') return result.value.diagnostics;
    const error: unknown = result.reason;
    const message =
      error instanceof SyntaxError
        ? 'Invalid JSON. Check the saved backend configuration.'
        : error instanceof Error
          ? error.message
          : 'Could not inspect the saved backend sources.';
    return [issue(marker, 'backend/inspection', message)];
  });
}

function range(item: BackendDiagnostic, source: string) {
  const line = item.line - 1;
  const column = item.column - 1;
  // The compiler uses UTF-16 offsets. Trim the trailing newline on a line limit so
  // the selection stops on the first excess line, even for a CRLF source.
  const span = source.slice(item.start, item.end);
  const parts = (item.code === 'backend/line-limit' ? span.replace(/\r\n?$|\n$/u, '') : span).split(
    /\r\n?|\n/u,
  );
  return new vscode.Range(
    line,
    column,
    line + parts.length - 1,
    (parts.length === 1 ? column : 0) + parts.at(-1)!.length,
  );
}

export async function backendProblems(
  root: string,
  target: BackendTarget = 'typescript',
  mode: BackendMode = 'managed',
  marker = target === 'rust'
    ? 'Cargo.toml'
    : target === 'go'
      ? 'go.mod'
      : target === 'python'
        ? 'srijika.python.json'
        : 'srijika.database.json',
) {
  return problemRanges(root, marker, diagnostics(root, target, mode, marker));
}

export async function pythonTypeProblems(root: string, marker: string, checker: string) {
  try {
    return await problemRanges(
      root,
      marker,
      inspectPythonTypes(root, checker).then((r) => r.diagnostics),
    );
  } catch {
    const diagnostic = new vscode.Diagnostic(
      new vscode.Range(0, 0, 0, 1),
      'Strict Python checks unavailable. Verify the absolute path in your Srijika Python Checker user setting or clear it. Architecture checks remain active.',
      vscode.DiagnosticSeverity.Warning,
    );
    diagnostic.source = 'Srijika Backend';
    diagnostic.code = 'backend/python-checker';
    return new Map([[marker, [diagnostic]]]);
  }
}

async function problemRanges(root: string, marker: string, results: Promise<BackendDiagnostic[]>) {
  const problems = new Map<string, vscode.Diagnostic[]>();
  const [files, items] = await Promise.all([SrijikaProjectFileSystem.open(root), results]);
  const sources = new Map<string, string>();
  for (const item of items) {
    // A workspace marker may live above apps/api. Only the controller supplies this
    // verified URI, and marker diagnostics never need to read that file.
    const missingBindings =
      item.code === 'backend/bindings' && !item.end && !(await files.isRegularFile(item.file));
    const file = missingBindings ? marker : item.file;
    const path = file === marker && !item.end && isAbsolute(marker) ? marker : files.resolve(file);
    let source = sources.get(item.file);
    if (source === undefined && item.end) {
      source = (await files.readText(item.file, 1024 * 1024)).source;
      sources.set(item.file, source);
    }
    const diagnostic = new vscode.Diagnostic(
      range(item, source ?? ''),
      item.message,
      vscode.DiagnosticSeverity.Error,
    );
    diagnostic.source = 'Srijika Backend';
    diagnostic.code = item.code;
    const entries = problems.get(path) ?? [];
    entries.push(diagnostic);
    problems.set(path, entries);
  }
  return problems;
}

async function productProblems(root: string) {
  const report = await productFindings(root);
  const problems = new Map<string, vscode.Diagnostic[]>();
  const publish = (file: string, line: number, column: number, code: string, message: string) => {
    const path = join(root, file);
    const item = new vscode.Diagnostic(
      new vscode.Range(line - 1, column - 1, line - 1, column),
      message,
      vscode.DiagnosticSeverity.Error,
    );
    item.source = 'Srijika Product';
    item.code = code;
    const existing = problems.get(path) ?? [];
    existing.push(item);
    problems.set(path, existing);
  };
  for (const d of report.diagnostics)
    publish(d.file, d.line, d.column, d.code, d.message + ' ' + d.remediation);
  if (report.truncated)
    publish(
      'srijika.rules.json',
      1,
      1,
      'product/truncated',
      'Additional findings omitted. Resolve the listed problems and check again.',
    );
  return problems;
}

function watchBackend(
  root: string,
  output: vscode.OutputChannel,
  marker: string,
): vscode.Disposable {
  const browser = marker === 'srijika.browser.json';
  const product = marker === 'srijika.rules.json';
  const label = browser ? 'Browser' : product ? 'Product' : 'Backend';
  const collection = vscode.languages.createDiagnosticCollection();
  const watcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(
      root,
      browser || product ? '**/*' : '{src,src/**,srijika.gateways.json,gateways,gateways/**}',
    ),
  );
  let revision = 0;
  let timer: NodeJS.Timeout | undefined;
  const refresh = async (current: number) => {
    try {
      const inspect = browser ? browserProblems : product ? productProblems : backendProblems;
      const problems = await inspect(root);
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
