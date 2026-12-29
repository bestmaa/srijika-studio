import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import {
  BackendImpactIndex,
  findSrijikaWorkspaceRoot,
  focusImpact,
  planAffectedTests,
  loadProjectImpact,
  readLiveContext,
  moduleNames,
  planModules,
  serviceWorkspaceAt,
  SrijikaProjectFileSystem,
  type ImpactNode,
} from '@srijika/developer-engine';
import { selectFolder } from './check-profile';
import { renderContext, renderModulePreview, type ContextAction } from './context-webview';

async function selectRoot() {
  const folder = await selectFolder();
  if (!folder) return;
  const fs = await SrijikaProjectFileSystem.open(folder.uri.fsPath);
  if (
    !(await fs.isRegularFile('srijika.config.json')) &&
    !(await fs.isRegularFile('srijika.browser.json'))
  ) {
    const parent = await findSrijikaWorkspaceRoot(fs.root).catch((error: unknown) => {
      if (error instanceof Error && error.message.startsWith('No srijika.workspace.json'))
        return undefined;
      throw error;
    });
    if (parent && parent !== fs.root)
      throw new Error('Open the service workspace root to include sibling apps.');
  }
  return fs;
}

export async function cliNotice(fs: SrijikaProjectFileSystem) {
  try {
    const file = 'node_modules/@srijika/cli/package.json';
    const pkg = JSON.parse((await fs.readText(file, 128 * 1024)).source) as {
      name?: string;
      srijikaCapabilities?: unknown;
    };
    if (
      pkg.name === '@srijika/cli' &&
      Array.isArray(pkg.srijikaCapabilities) &&
      pkg.srijikaCapabilities.includes('module-plan-v1')
    )
      return 'Run srijika add with the same options and --dry-run. Compare the plan ID before applying.';
    return 'The local CLI does not advertise module plans. Update it before applying this preview.';
  } catch {
    return 'No readable local CLI found. Preview uses the built-in planner. Check that your CLI supports add --plan-id before applying.';
  }
}

export async function previewModule() {
  const fs = await selectRoot();
  if (!fs) return;
  if (
    !(await fs.isRegularFile('srijika.workspace.json')) &&
    !(await fs.isRegularFile('srijika.database.json'))
  )
    throw new Error('Choose a service workspace or an initialized API folder.');
  const choice = await vscode.window.showQuickPick([...moduleNames], {
    title: 'Preview module · no files will be changed',
  });
  if (!choice) return;
  const entry = await serviceWorkspaceAt(fs.root);
  const dashboards = entry?.workspace.apps.filter((a) => a.kind !== 'api') ?? [];
  let ui: string | undefined;
  if (dashboards.length) {
    const selected = await vscode.window.showQuickPick(
      [
        { label: 'API only', ui: undefined },
        ...dashboards.map((a) => ({ label: 'API + ' + a.id, ui: a.id })),
      ],
      { title: 'Choose a module target' },
    );
    if (!selected) return;
    ui = selected.ui;
  }
  const plan = await planModules(fs.root, choice, { app: 'api', ...(ui ? { ui } : {}) });
  const html = renderModulePreview(plan, await cliNotice(fs));
  const panel = vscode.window.createWebviewPanel(
    'srijika.modulePreview',
    'Preview · ' + choice,
    vscode.ViewColumn.Beside,
    { enableScripts: false, localResourceRoots: [] },
  );
  panel.webview.html = html;
}

async function openSource(fs: SrijikaProjectFileSystem, node: ImpactNode) {
  const { file, line, column } = node.location;
  await fs.inspectRegularFile(file);
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(fs.resolve(file)));
  if (doc.isDirty) throw new Error('Save the source and refresh the context first.');
  await vscode.window.showTextDocument(doc, {
    selection: new vscode.Range(line - 1, column - 1, line - 1, column - 1),
  });
}

function report(error: unknown) {
  void vscode.window.showErrorMessage(
    'Srijika · ' + (error instanceof Error ? error.message : String(error)),
  );
}

export async function focusContext() {
  const fs = await selectRoot();
  if (!fs) return;
  const index = new BackendImpactIndex();
  const selectedRoot = fs.root;
  async function load() {
    const { root, graph } = await loadProjectImpact(selectedRoot, index);
    if (root !== selectedRoot) throw new Error('Open the workspace root first.');
    return graph;
  }
  const graph = await load();
  if (!graph.nodes.length)
    throw new Error('No connections yet. Save a source file in this project.');
  const selected = await vscode.window.showQuickPick(
    graph.nodes.map((node) => ({
      label: node.label,
      description: node.kind,
      detail: node.id,
      node,
    })),
    { title: 'Focus change context', matchOnDescription: true, matchOnDetail: true },
  );
  if (!selected) return;
  let page = focusImpact(graph, selected.node.id);
  const command = 'srijika.context.' + randomUUID();
  const panel = vscode.window.createWebviewPanel(
    'srijika.context',
    'Change context',
    vscode.ViewColumn.Beside,
    { enableScripts: false, enableCommandUris: [command], localResourceRoots: [] },
  );
  const actions = new Map<string, ContextAction>();
  let generation = 0;
  function draw(currentGraph: typeof graph) {
    actions.clear();
    panel.webview.html = renderContext(
      page,
      (action) => {
        const key = randomUUID();
        actions.set(key, action);
        return 'command:' + command + '?' + encodeURIComponent(JSON.stringify([key]));
      },
      planAffectedTests(currentGraph, [page.target.id]),
    );
  }
  const registration = vscode.commands.registerCommand(command, async (key: string) => {
    const action = actions.get(key);
    if (!action) return;
    const current = ++generation;
    try {
      const next = await load();
      if (generation !== current) return;
      if (action.kind !== 'refresh' && page.revision !== next.revision)
        throw new Error('Saved files changed. Refresh the context before continuing.');
      if (action.kind === 'open') {
        const node =
          action.id === page.target.id
            ? page.target
            : page.items.find((item) => item.node.id === action.id)?.node;
        if (node) await openSource(fs, node);
        return;
      }
      page = focusImpact(next, action.kind === 'focus' ? action.id : page.target.id, {
        offset: action.kind === 'page' ? action.offset : 0,
      });
      draw(next);
    } catch (error) {
      report(error);
    }
  });
  panel.onDidDispose(() => {
    generation++;
    actions.clear();
    registration.dispose();
  });
  draw(graph);
}

export async function openLiveContext() {
  const fs = await selectRoot();
  if (!fs) return;
  const selector = await vscode.window.showInputBox({
    title: 'Read compact change context',
    prompt: 'Enter a file path, route or resource ID',
    placeHolder: 'file:src/App.tsx',
  });
  if (!selector?.trim()) return;
  const page = await readLiveContext(fs.root, { selector: selector.trim() });
  const doc = await vscode.workspace.openTextDocument({
    language: 'json',
    content: JSON.stringify(page, null, 2),
  });
  await vscode.window.showTextDocument(doc, {
    preview: true,
    viewColumn: vscode.ViewColumn.Beside,
  });
}

export function registerProjectContext() {
  return vscode.Disposable.from(
    vscode.commands.registerCommand('srijika.liveContext', () => openLiveContext().catch(report)),
    vscode.commands.registerCommand('srijika.focusContext', () => focusContext().catch(report)),
    vscode.commands.registerCommand('srijika.previewModule', () => previewModule().catch(report)),
  );
}
