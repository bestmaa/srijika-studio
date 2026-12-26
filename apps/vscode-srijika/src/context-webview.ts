import type { AffectedTestPlan, focusImpact, planModules } from '@srijika/developer-engine';

type Page = ReturnType<typeof focusImpact>;
type Preview = Awaited<ReturnType<typeof planModules>>;
export const escape = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
export function layout(title: string, heading: string, subtitle: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>
:root{color-scheme:light dark;--line:var(--vscode-panel-border,#d4ddeb);--accent:var(--vscode-textLink-foreground,#1154ac);--muted:var(--vscode-descriptionForeground,#526176);--soft:var(--vscode-textCodeBlock-background,#f1f5fa)}
@media(prefers-color-scheme:dark){:root{--line:var(--vscode-panel-border,#334356);--accent:var(--vscode-textLink-foreground,#78cfff);--muted:var(--vscode-descriptionForeground,#a4b5c8);--soft:var(--vscode-textCodeBlock-background,#162337)}}
*{box-sizing:border-box}
body{font:14px/1.55 var(--vscode-font-family,system-ui);background:var(--vscode-editor-background,light-dark(#fff,#101923));color:var(--vscode-foreground,light-dark(#17263c,#e6f0fe));margin:0;padding:0}
main{max-width:880px;margin:auto;padding:clamp(14px,4vw,36px);overflow-wrap:anywhere}
header{margin-bottom:24px} small,p{color:var(--muted);font-size:13px;margin:2px 0} header>strong{color:var(--accent);font-size:12px;text-transform:uppercase;letter-spacing:.11em}
h1{font-size:clamp(22px,4vw,28px);letter-spacing:-.02em;margin:.2em 0;font-weight:600}h2{font-size:16px;margin:24px 0 8px}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}a:focus-visible{outline:2px solid var(--vscode-focusBorder,var(--accent));outline-offset:3px}
article{display:grid;grid-template-columns:minmax(76px,15%) minmax(0,1fr) auto;align-items:start;gap:12px;border-bottom:1px solid var(--line);padding:12px 0}
article b{font-size:13px;color:var(--muted);text-transform:capitalize;font-weight:500}article strong,article small{display:block;font-weight:500}
article small{font-weight:400}article a:last-child{font-size:13px}
aside,nav{background:var(--soft);border-left:3px solid var(--accent);padding:12px 16px}
nav{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}
code{font:13px/1.6 var(--vscode-editor-font-family,monospace)}
pre{white-space:pre-wrap;overflow-wrap:anywhere}details{margin:10px 0}summary{cursor:pointer;color:var(--accent)}
@media(max-width:450px){article{grid-template-columns:1fr auto;gap:2px}article b{grid-column:1/-1}article a:last-child{padding-left:8px}}
</style></head><body><main><header><strong>${escape(title)}</strong><h1>${escape(heading)}</h1><p>${escape(subtitle)}</p></header>${body}</main></body></html>`;
}

export type ContextAction =
  { kind: 'open' | 'focus'; id: string } | { kind: 'page'; offset: number } | { kind: 'refresh' };

function verification(plan?: AffectedTestPlan) {
  if (!plan) return '';
  if (plan.mode === 'fallback')
    return (
      '<details><summary>Run the full suite · ' +
      plan.warnings.length +
      (plan.warnings.length === 1
        ? ' verification warning</summary>'
        : ' verification warnings</summary>') +
      plan.warnings
        .slice(0, 5)
        .map((w) => '<p>' + escape(w) + '</p>')
        .join('') +
      (plan.warnings.length > 5
        ? '<p>Use the task command to page through all warnings.</p>'
        : '') +
      '</details>'
    );
  return (
    '<p>Selected tests · ' +
    plan.tests.length +
    (plan.tests.length === 1 ? ' file' : ' files') +
    ' across all pages</p>'
  );
}

export function renderContext(
  page: Page,
  link: (action: ContextAction) => string,
  plan?: AffectedTestPlan,
) {
  const row = (hit: Page['items'][number]) => {
    const { node, reason, path } = hit;
    return `<article><b>${escape(node.kind)}</b><div><strong><a href="${escape(link({ kind: 'focus', id: node.id }))}">${escape(node.label)}</a></strong><small>${escape(reason)} · ${path.length} ${path.length === 1 ? 'step' : 'steps'}</small><small>${escape(node.location.file)}:${node.location.line}</small></div><a href="${escape(link({ kind: 'open', id: node.id }))}" aria-label="Open ${escape(node.id)}">Open ↗</a></article>`;
  };
  const group = (title: string, hits: Page['items']) =>
    hits.length ? '<h2>' + title + ' · ' + hits.length + '</h2>' + hits.map(row).join('') : '';
  const main = page.items.filter((i) => i.node.kind !== 'test');
  const navigation = `<nav><a href="${escape(link({ kind: 'open', id: page.target.id }))}">Open source ↗</a><span>${page.items.length ? page.offset + 1 + '–' + (page.offset + page.items.length) : 0} of ${page.total} connections</span>
 ${page.offset ? '<a href="' + escape(link({ kind: 'page', offset: 0 })) + '">First page</a>' : ''}
 ${page.nextOffset !== null ? '<a href="' + escape(link({ kind: 'page', offset: page.nextOffset })) + '">Next page →</a>' : ''}
 <a href="${escape(link({ kind: 'refresh' }))}">Refresh</a></nav>`;
  const body =
    navigation +
    verification(plan) +
    group(
      'Related tests',
      page.items.filter((i) => i.node.kind === 'test'),
    ) +
    group(
      'Affected callers',
      main.filter((i) => i.relation === 'caller'),
    ) +
    group(
      'Dependencies',
      main.filter((i) => i.relation === 'uses'),
    ) +
    group(
      'Shared by callers',
      main.filter((i) => i.relation === 'reuse'),
    ) +
    (page.depthLimited ? '<p>Depth limit reached. Select a connection to continue.</p>' : '');
  return layout(
    'Change context · ' + page.target.kind,
    page.target.label,
    page.target.location.file +
      ':' +
      page.target.location.line +
      ' · revision ' +
      page.revision.slice(0, 10),
    body,
  );
}

export function renderModulePreview(plan: Preview, notice: string) {
  const files = plan.files
    .map(
      (f) =>
        '<article><b>' +
        escape(f.status) +
        '</b><code>' +
        escape(f.path) +
        '</code><small>' +
        (f.edited ? 'Local edits' : '') +
        '</small></article>',
    )
    .join('');
  return layout(
    'Module preview · ' + plan.app,
    plan.module,
    'Review only. No files or migrations have been applied.',
    '<aside>' +
      escape(notice) +
      '</aside><h2>Install order</h2><p>' +
      escape(plan.modules.join(' → ')) +
      '</p>' +
      '<h2>Database · ' +
      escape(plan.migration.driver) +
      '</h2><p>' +
      escape(plan.migration.resources.join(', ')) +
      '</p>' +
      '<details><summary>Migration preview</summary><pre><code>' +
      escape(plan.migration.sql.join('\n')) +
      '</code></pre></details>' +
      (plan.registration ? '<p>' + escape(plan.registration) + '</p>' : '') +
      '<h2>Files · ' +
      plan.files.length +
      '</h2>' +
      files +
      '<h2>Review ID</h2><code>' +
      escape(plan.planId) +
      '</code>',
  );
}
