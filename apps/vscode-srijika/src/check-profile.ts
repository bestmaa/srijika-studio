import * as vscode from 'vscode';
import { inspectBrowserProject, SrijikaProjectFileSystem } from '@srijika/developer-engine';

export const profiles = ['all', 'code', 'visual'] as const;
export type CheckProfile = (typeof profiles)[number];
export function checks(profile: unknown) {
  return { code: profile !== 'visual', visual: profile !== 'code' };
}
export function selectedChecks(uri: vscode.Uri) {
  return checks(
    vscode.workspace.getConfiguration('srijika', uri).get<string>('checkProfile', 'all'),
  );
}

export async function selectFolder() {
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (!folders.length) throw new Error('Open a project folder first.');
  const folder = folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick();
  if (folder && folder.uri.scheme !== 'file') throw new Error('Choose a local project folder.');
  return folder;
}

export async function chooseCheckProfile() {
  const folder = await selectFolder();
  if (!folder) return;
  const config = vscode.workspace.getConfiguration('srijika', folder.uri);
  const options = {
    all: 'Code ownership and visual compatibility',
    code: 'Code ownership only',
    visual: 'Visual compatibility only',
  };
  const selected = await vscode.window.showQuickPick(
    profiles.map((label) => ({ label, description: options[label] })),
    {
      title: 'Srijika checks · ' + folder.name,
      placeHolder: 'Current profile · ' + config.get('checkProfile', 'all'),
    },
  );
  if (!selected) return;
  const multi = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
  await config.update(
    'checkProfile',
    selected.label,
    multi ? vscode.ConfigurationTarget.WorkspaceFolder : vscode.ConfigurationTarget.Workspace,
  );
}

export async function browserProblems(root: string) {
  const fs = await SrijikaProjectFileSystem.open(root);
  const problems = new Map<string, vscode.Diagnostic[]>();
  for (const issue of (await inspectBrowserProject(root)).diagnostics) {
    const line = Math.max(0, issue.line - 1);
    const diagnostic = new vscode.Diagnostic(
      new vscode.Range(line, 0, line, 1),
      '[' + issue.owner + '] ' + issue.message,
      vscode.DiagnosticSeverity.Error,
    );
    diagnostic.source = 'Srijika Browser';
    diagnostic.code = 'srijika/browser';
    const path = fs.resolve(issue.file);
    const entries = problems.get(path) ?? [];
    entries.push(diagnostic);
    problems.set(path, entries);
  }
  return problems;
}
