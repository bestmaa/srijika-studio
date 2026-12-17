import { createHash } from 'node:crypto';
import * as vscode from 'vscode';
import type { ImpactEdge, ImpactNode } from '@srijika/developer-engine';
import { sourceLabel, type Direction } from './backend-impact-model';

const escape = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const styles = `
  body { overflow-wrap: anywhere; line-height: 1.5; }
  h1 { font-size: 1.45em; margin: 1em 0 .1em; }
  p { margin: 0 0 1em; color: var(--vscode-descriptionForeground); }
  ul { padding: 0; margin: 0 0 1.5em .4em; list-style: none; }
  ul li { position: relative; padding: .15em 0 .15em 1.5em; }
  ul li::before, ul li::after {
    content: ""; position: absolute; left: 0;
    border-inline-start: 1px solid var(--vscode-descriptionForeground);
  }
  ul li::before {
    top: 0; height: .9em; width: 1em;
    border-bottom: 1px solid var(--vscode-descriptionForeground);
  }
  ul li:not(:last-child)::after { top: .9em; bottom: 0; }
  ol { padding: 0 0 0 1.7em; }
  ol li { margin: .35em 0; }
  body > ol > li { margin-bottom: 1em; }
  code { display: block; white-space: normal; padding: .15em .4em; }
`;
const styleHash = createHash('sha256').update(styles).digest('base64');

export interface Destination {
  node: ImpactNode;
  path: ImpactEdge[];
}

export function showImpactDiagram(
  current: ImpactNode,
  direction: Direction,
  page: Destination[],
  total: number,
  offset: number,
) {
  const panel = vscode.window.createWebviewPanel(
    'srijika.backendImpact',
    'Backend connections',
    vscode.ViewColumn.Beside,
    { enableScripts: false, localResourceRoots: [] },
  );
  const rows = page
    .slice(0, 8)
    .map(({ node }) => '<li>' + escape(node.label) + '</li>')
    .join('');
  const items = page
    .map(({ node, path }) => {
      const steps = path
        .slice(0, 12)
        .map(
          (edge) =>
            '<li>' +
            escape(edge.reason) +
            '<code>' +
            escape(sourceLabel(edge.location)) +
            '</code></li>',
        )
        .join('');
      const extra =
        path.length > 12 ? '<p>Use Inspect impact path for all ' + path.length + ' steps.</p>' : '';
      return (
        '<li><strong>' + escape(node.label) + '</strong><ol>' + steps + '</ol>' + extra + '</li>'
      );
    })
    .join('');
  panel.webview.html =
    '<!doctype html><html lang="en"><head><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src &apos;sha256-' +
    styleHash +
    '&apos;"><title>Backend connections</title><style>' +
    styles +
    '</style></head><body><h1>' +
    escape(current.label) +
    '</h1><p>' +
    direction +
    ' · ' +
    total +
    ' reachable nodes</p><ul aria-label="Reachable nodes">' +
    rows +
    '</ul><ol start="' +
    (offset + 1) +
    '">' +
    items +
    '</ol></body></html>';
}
