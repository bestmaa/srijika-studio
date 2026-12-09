import * as vscode from 'vscode';
import {
  BackendImpactIndex,
  loadBackendImpact,
  SrijikaProjectFileSystem,
  traceImpact,
  type ImpactNode,
} from '@srijika/developer-engine';

const escape = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
export async function openBackendImpact() {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const chosen = folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick();
  if (!chosen) return;
  const root = chosen.uri.fsPath,
    index = new BackendImpactIndex();
  let focus: string | undefined,
    direction: 'upstream' | 'downstream' = 'downstream',
    app: string | undefined;
  let offset = 0;
  for (;;) {
    const { graph, root: workspace } = await loadBackendImpact(root, index);
    const current = graph.nodes.find((n) => n.id === focus);
    if (!current) {
      const pick = await vscode.window.showQuickPick(
        graph.nodes.map((node) => ({
          label: node.label,
          description: node.kind,
          detail: node.id,
          node,
        })),
        {
          title: 'Backend connections',
          matchOnDescription: true,
          matchOnDetail: true,
          placeHolder: 'Search resources, fields, operations, screens and tests',
        },
      );
      if (!pick) return;
      focus = pick.node.id;
      offset = 0;
      continue;
    }
    const result = traceImpact(graph, current.id, direction, {
      offset,
      limit: 30,
      ...(app && { app }),
    });
    if (offset && !result.items.length) {
      offset = 0;
      continue;
    }
    const page = result.items;
    type Pick = vscode.QuickPickItem & { action: string; node?: ImpactNode };
    const controls: Pick[] = [
      { label: '$(go-to-file) Open source', action: 'source' },
      { label: '$(graph) View diagram and paths', action: 'diagram' },
      { label: '$(arrow-swap) Switch direction', action: 'direction' },
      { label: '$(filter) Filter by app', action: 'app' },
      { label: '$(search) Select another node', action: 'select' },
      { label: '$(refresh) Refresh after edits', action: 'refresh' },
    ];
    if (offset) controls.push({ label: '$(arrow-left) Previous page', action: 'previous' });
    if (offset + page.length < result.total)
      controls.push({ label: '$(arrow-right) Next page', action: 'next' });
    const pick = await vscode.window.showQuickPick<Pick>(
      [
        ...controls,
        ...page.map(({ node, path }) => ({
          label: node.label,
          description: node.kind,
          detail: path.map((e) => e.reason).join(' → '),
          action: 'follow',
          node,
        })),
      ],
      {
        title: current.label + ' · ' + direction + ' · ' + (app ?? 'all apps'),
        matchOnDetail: true,
      },
    );
    if (!pick) return;
    switch (pick.action) {
      case 'source': {
        const fs = await SrijikaProjectFileSystem.open(workspace);
        await fs.inspectRegularFile(current.location.file);
        const doc = await vscode.workspace.openTextDocument(
          vscode.Uri.file(fs.resolve(current.location.file)),
        );
        const loc = new vscode.Position(current.location.line - 1, current.location.column - 1);
        await vscode.window.showTextDocument(doc, { selection: new vscode.Range(loc, loc) });
        return;
      }
      case 'diagram': {
        const panel = vscode.window.createWebviewPanel(
          'srijika.backendImpact',
          'Backend connections',
          vscode.ViewColumn.Beside,
          { enableScripts: false, localResourceRoots: [] },
        );
        const title = escape(current.label);
        const rows = page
          .slice(0, 8)
          .map(
            ({ node }, i) =>
              '<path d="M 8 8 V ' +
              (i * 28 + 15) +
              ' H 36" fill="none" stroke="currentColor"/><text x="44" y="' +
              (i * 28 + 19) +
              '" fill="currentColor">' +
              escape(node.label) +
              '</text>',
          )
          .join('');
        const items = page
          .map(
            ({ node, path }) =>
              '<li><strong>' +
              escape(node.label) +
              '</strong><br>' +
              path.map((e) => escape(e.reason)).join(' → ') +
              '</li>',
          )
          .join('');
        panel.webview.html =
          '<!doctype html><html lang="en"><head><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;"><title>Backend connections</title></head><body><h1>' +
          title +
          '</h1><p>' +
          direction +
          ' · ' +
          result.total +
          ' reachable nodes</p><svg role="img" aria-label="Reachable nodes" viewBox="0 0 640 ' +
          Math.max(25, Math.min(page.length, 8) * 28 + 8) +
          '">' +
          rows +
          '</svg><ol start="' +
          (offset + 1) +
          '">' +
          items +
          '</ol></body></html>';
        return;
      }
      case 'direction':
        direction = direction === 'upstream' ? 'downstream' : 'upstream';
        offset = 0;
        break;
      case 'select':
        focus = undefined;
        offset = 0;
        break;
      case 'app': {
        const pickApp = await vscode.window.showQuickPick([
          'All apps',
          ...new Set(graph.nodes.flatMap((n) => (n.app ? [n.app] : []))),
        ]);
        if (pickApp) {
          app = pickApp === 'All apps' ? undefined : pickApp;
          offset = 0;
        }
        break;
      }
      case 'next':
        offset += 30;
        break;
      case 'previous':
        offset = Math.max(0, offset - 30);
        break;
      case 'follow':
        focus = pick.node!.id;
        offset = 0;
        break;
    }
  }
}
