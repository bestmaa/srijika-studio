import * as vscode from 'vscode';
import {
  BackendImpactIndex,
  SrijikaProjectFileSystem,
  traceImpact,
  type BackendImpactGraph,
  type ImpactNode,
} from '@srijika/developer-engine';
import { showImpactDiagram, type Destination } from './backend-impact-diagram';
import {
  affectedTests,
  operationOwner,
  pathSteps,
  sourceLabel,
  type Direction,
  type Location,
} from './backend-impact-model';
import { impactSnapshot, type ImpactProject } from './backend-impact-project';

const pageSize = 30;
const matching = { matchOnDescription: true, matchOnDetail: true };
function describe(node: ImpactNode) {
  return {
    label: node.label,
    description: node.kind,
    detail: sourceLabel(node.location) + ' · ' + node.id,
    node,
  };
}
function destination({ node, path }: Destination) {
  const summary = path
    .slice(0, 4)
    .map((e) => e.reason)
    .join(' → ');
  return {
    label: node.label,
    description: node.kind,
    detail: summary + (path.length > 4 ? ' …' : '') + ' · ' + sourceLabel(node.location),
    node,
  };
}

async function inspectPath(graph: BackendImpactGraph, page: Destination[], direction: Direction) {
  const pick = await vscode.window.showQuickPick(
    page.map((hit) => ({ ...destination(hit), path: hit.path })),
    {
      title: 'Inspect impact path',
      placeHolder: 'Choose a destination on this page',
      ...matching,
    },
  );
  if (!pick) return;
  const step = await vscode.window.showQuickPick(pathSteps(graph, pick.path, direction), {
    title: pick.label + ' · ' + direction,
    placeHolder: 'Open the source of a connection',
    ...matching,
  });
  return step?.location;
}

function currentProject(project: ImpactProject) {
  if (project.isCurrent && !project.isCurrent())
    throw new Error('Backend sources changed. Save your changes and reopen Backend Connections.');
}

async function openSource(root: string, at: Location, project: ImpactProject) {
  const fs = await SrijikaProjectFileSystem.open(root);
  await fs.inspectRegularFile(at.file);
  currentProject(project);
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(fs.resolve(at.file)));
  currentProject(project);
  if (doc.isDirty) throw new Error('Save ' + at.file + ' and reopen Backend Connections.');
  const start = new vscode.Position(at.line - 1, at.column - 1);
  const end =
    at.end !== undefined && at.start !== undefined && at.end > at.start && at.end - at.start <= 256
      ? (doc.positionAt?.(at.end) ?? start)
      : start;
  await vscode.window.showTextDocument(doc, { selection: new vscode.Range(start, end) });
}

async function selectedWorkspace() {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const chosen = folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick();
  if (chosen) return { root: chosen.uri.fsPath };
}

type Command =
  | 'source'
  | 'owner'
  | 'tests'
  | 'path'
  | 'diagram'
  | 'direction'
  | 'app'
  | 'select'
  | 'refresh'
  | 'previous'
  | 'next';
type Pick = vscode.QuickPickItem & ({ action: Command } | { action: 'follow'; node: ImpactNode });

function chooseConnection(
  current: ImpactNode,
  owner: ImpactNode | undefined,
  tests: ImpactNode[],
  result: ReturnType<typeof traceImpact>,
  offset: number,
  app: string | undefined,
  architectureOnly: boolean,
) {
  const { direction, items: page } = result;
  const controls: Pick[] = [
    {
      label: '$(go-to-file) Open source',
      action: 'source',
      detail: sourceLabel(current.location),
    },
  ];
  if (owner)
    controls.push({
      label: '$(symbol-method) Open operation owner',
      action: 'owner',
      detail: sourceLabel(owner.location),
    });
  controls.push({
    label: '$(beaker) Affected tests',
    action: 'tests',
    description: tests.length + ' across all apps',
  });
  if (page.length) controls.push({ label: '$(list-tree) Inspect impact path', action: 'path' });
  controls.push(
    { label: '$(graph) View diagram and paths', action: 'diagram' },
    {
      label: '$(arrow-swap) Switch direction',
      action: 'direction',
      description: direction === 'upstream' ? 'Show affected consumers' : 'Show dependencies',
    },
  );
  if (!architectureOnly) controls.push({ label: '$(filter) Filter by app', action: 'app' });
  controls.push(
    { label: '$(search) Select another node', action: 'select' },
    { label: '$(refresh) Refresh after edits', action: 'refresh' },
  );
  if (offset) controls.push({ label: '$(arrow-left) Previous page', action: 'previous' });
  if (result.nextOffset !== null)
    controls.push({ label: '$(arrow-right) Next page', action: 'next' });
  return vscode.window.showQuickPick<Pick>(
    [...controls, ...page.map((hit): Pick => ({ ...destination(hit), action: 'follow' }))],
    {
      title: [
        current.label,
        direction,
        architectureOnly ? 'source' : (app ?? 'all apps'),
        result.total + ' connections',
      ].join(' · '),
      ...matching,
    },
  );
}

export async function openBackendImpact(selected?: ImpactProject) {
  const project: ImpactProject | undefined = selected ?? (await selectedWorkspace());
  if (!project) return;
  const index = new BackendImpactIndex();
  let focus: string | undefined,
    direction: Direction = 'downstream',
    app: string | undefined;
  let offset = 0;
  currentProject(project);
  let snapshot = await impactSnapshot(project, index);
  for (;;) {
    const { graph, root } = snapshot;
    currentProject(project);
    const current = graph.nodes.find((n) => n.id === focus);
    if (!current) {
      const pick = await vscode.window.showQuickPick(graph.nodes.map(describe), {
        ...matching,
        title: project.architectureOnly ? 'Backend source connections' : 'Backend connections',
        placeHolder: 'Search files, resources, operations, fields and tests',
      });
      if (!pick) return;
      focus = pick.node.id;
      offset = 0;
      continue;
    }
    const result = traceImpact(graph, current.id, direction, {
      offset,
      limit: pageSize,
      ...(app && { app }),
    });
    const page = result.items;
    if (offset && !page.length) {
      offset = 0;
      continue;
    }
    const owner = operationOwner(graph, current);
    const tests = affectedTests(graph, current.id);
    const pick = await chooseConnection(
      current,
      owner,
      tests,
      result,
      offset,
      app,
      !!project.architectureOnly,
    );
    if (!pick) return;
    if (pick.action === 'refresh') {
      if (project.refresh && !project.refresh())
        throw new Error('Save your changes and reopen Backend Connections.');
      snapshot = await impactSnapshot(project, index);
      offset = 0;
      continue;
    }
    currentProject(project);
    let at: Location | undefined;
    switch (pick.action) {
      case 'source':
        at = current.location;
        break;
      case 'owner':
        at = owner?.location;
        break;
      case 'tests': {
        if (!tests.length) {
          void vscode.window.showInformationMessage('No affected tests found in this project.');
          continue;
        }
        const test = await vscode.window.showQuickPick(tests.map(describe), {
          title: 'Affected tests · ' + current.label,
          placeHolder: 'Choose a test to open its source',
          ...matching,
        });
        at = test?.node.location;
        break;
      }
      case 'path':
        at = await inspectPath(graph, page, direction);
        break;
      case 'direction':
        direction = direction === 'upstream' ? 'downstream' : 'upstream';
        offset = 0;
        break;
      case 'select':
        focus = undefined;
        offset = 0;
        break;
      case 'app': {
        const selection = await vscode.window.showQuickPick([
          'All apps',
          ...new Set(graph.nodes.flatMap((n) => (n.app ? [n.app] : []))),
        ]);
        if (selection) {
          app = selection === 'All apps' ? undefined : selection;
          offset = 0;
        }
        break;
      }
      case 'next':
        offset += pageSize;
        break;
      case 'previous':
        offset = Math.max(0, offset - pageSize);
        break;
      case 'follow':
        focus = pick.node.id;
        offset = 0;
        break;
    }
    if (!at && pick.action !== 'diagram') continue;
    currentProject(project);
    const latest = await impactSnapshot(project, index);
    currentProject(project);
    if (root !== latest.root || graph.revision !== latest.graph.revision) {
      snapshot = latest;
      void vscode.window.showInformationMessage('Backend sources changed. Connections refreshed.');
      offset = 0;
      continue;
    }
    if (at) await openSource(root, at, project);
    else showImpactDiagram(current, direction, page, result.total, offset);
    return;
  }
}
