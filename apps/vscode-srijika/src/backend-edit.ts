import * as vscode from 'vscode';
import { applyBackendEdit, planBackendEdit } from '@srijika/developer-engine';

import type { BackendProject } from './backend-workspace';

export async function editBackendOperation(project: BackendProject & { isCurrent(): boolean }) {
  if (project.mode === 'architecture-only')
    throw new Error(
      'Architecture-only projects own their routes. Edit the operation in your server.',
    );
  const scope = {
    target: project.target,
    apiRoot: project.root,
    standalone: project.directory === project.root,
  };
  function check() {
    if (!project.isCurrent())
      throw new Error('Backend changed. Save your edits and review the operation again.');
  }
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
  check();
  const plan = await planBackendEdit(project.root, change, scope);
  check();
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
    check();
    await applyBackendEdit(project.root, change, plan.planId, scope);
    await vscode.window.showInformationMessage('Backend operation saved.');
  }
}
