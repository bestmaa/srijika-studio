import { relative, sep } from 'node:path';
import * as vscode from 'vscode';
import { SrijikaProjectFileSystem } from '@srijika/developer-engine';
import { ignored, inside, type BackendProject } from './backend-workspace';

const excluded = new Set([
  ...ignored,
  '.venv',
  'venv',
  '.tox',
  '.nox',
  '__pycache__',
  '.mypy_cache',
  '.pytest_cache',
  '.ruff_cache',
  '__pypackages__',
  'site-packages',
]);

export async function plainPython(
  folder: vscode.WorkspaceFolder,
): Promise<BackendProject | undefined> {
  const [file] = await vscode.workspace.findFiles(
    new vscode.RelativePattern(folder, '**/*.py'),
    '**/{' + [...excluded].join(',') + '}/**',
    1,
  );
  const root = folder.uri.fsPath;
  if (!file || !file.fsPath.endsWith('.py') || !inside(root, file.fsPath)) return;
  const path = relative(root, file.fsPath).split(sep);
  if (path.some((name) => excluded.has(name))) return;
  const fs = await SrijikaProjectFileSystem.open(root);
  await fs.inspectRegularFile(path.join('/'));
  return {
    root,
    directory: root,
    workspaceRoot: root,
    marker: file.fsPath,
    target: 'python',
    mode: 'architecture-only',
  };
}

export function userChecker(trusted: boolean, setting: { globalValue?: unknown } | undefined) {
  const path = setting?.globalValue;
  return trusted && typeof path === 'string' && path.trim() ? path : undefined;
}

export function pythonChecker() {
  if (!vscode.workspace.isTrusted) return;
  const setting = vscode.workspace.getConfiguration('srijika').inspect<string>('pythonChecker');
  return userChecker(true, setting);
}
