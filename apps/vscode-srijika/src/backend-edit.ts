import * as vscode from 'vscode';
import { applyBackendEdit, planBackendEdit } from '@srijika/developer-engine';

export async function editBackendOperation() {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const root = folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick();
  if (!root) return;
  const resource = await vscode.window.showInputBox({
    title: 'Resource ID',
    placeHolder: 'orders',
  });
  if (!resource) return;
  const operation = await vscode.window.showInputBox({
    title: 'Operation',
    placeHolder: 'list, read, create, update, delete or a custom name',
  });
  if (!operation) return;
  const mode = await vscode.window.showQuickPick(['Enable or update policy', 'Disable'], {
    title: resource + ' · ' + operation,
  });
  if (!mode) return;
  const enabled = mode !== 'Disable';
  const policy = enabled ? await vscode.window.showInputBox({ title: 'Named policy' }) : undefined;
  if (enabled && !policy) return;
  const change = { resource, operation, enabled, ...(policy && { policy }) };
  const plan = await planBackendEdit(root.uri.fsPath, change);
  const chosen = await vscode.window.showInformationMessage(
    'Apply operation change?',
    {
      modal: true,
      detail:
        plan.file +
        ':' +
        plan.line +
        '\n− ' +
        plan.before +
        '\n+ ' +
        plan.after +
        '\n' +
        plan.affectedTests.join('\n'),
    },
    'Apply',
  );
  if (chosen === 'Apply') {
    await applyBackendEdit(root.uri.fsPath, change, plan.planId);
    await vscode.window.showInformationMessage('Backend operation saved.');
  }
}
