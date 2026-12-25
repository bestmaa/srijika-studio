import { srijikaMarkUri } from '@srijika/developer-engine';
import type { UsageSummary } from './usage-summary.js';
import { reportCss } from './usage-styles.js';
import { breakdowns, dataTables, escapeLabel } from './usage-breakdown.js';

const number = (value: number | null) => (value === null ? '—' : value.toLocaleString('en-US'));
function money(value: number | null) {
  if (value === null) return 'Unavailable';
  return value > 0 && value < 0.000001
    ? '&lt;$0.000001'
    : '$' + value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
}
const title = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
const timestamp = (at: number) => new Date(at).toISOString().slice(0, 19).replace('T', ' ');

export function usageText(report: UsageSummary) {
  const { totals: t, byTask } = report;
  if (!t.count) return 'No usage recorded. Run context with --record to collect counters.';
  return [
    t.count +
      ' records · ' +
      number(t.bytes) +
      ' bytes · ' +
      number(t.estimatedTokens) +
      ' estimated tokens · ' +
      number(t.elapsedMs) +
      ' ms',
    'Measured tokens · ' +
      number(t.input) +
      ' input · ' +
      number(t.cached) +
      ' cached · ' +
      number(t.output) +
      ' output',
    'Total input · ' +
      number(t.totalInput) +
      ' including cached · ' +
      number(t.reasoning) +
      ' reasoning within output',
    'Source summaries · ' + number(t.reused) + ' reused · ' + number(t.parsed) + ' parsed',
    'Cost · ' + money(t.costUSD).replace('&lt;', '<') + ' · ' + t.unpriced + ' unpriced',
    ...byTask.map(
      (row) =>
        title(row.task) +
        ' · ' +
        row.count +
        ' records · ' +
        number(row.elapsedMs) +
        ' ms · ' +
        money(row.costUSD).replace('&lt;', '<'),
    ),
    'Provider-reported cost · ' +
      money(t.reportedUSD).replace('&lt;', '<') +
      ' · Rate estimate · ' +
      money(t.estimatedCostUSD).replace('&lt;', '<'),
    ...breakdowns(report).flatMap(({ label, rows }) =>
      rows.map((row) =>
        [
          label + ' ' + row.name,
          number(row.count) + ' records',
          number(row.estimatedTokens) + ' estimated',
          number(row.totalInput) + ' total input',
          number(row.cached) + ' cached',
          number(row.output) + ' output',
          money(row.costUSD).replace('&lt;', '<'),
        ].join(' · '),
      ),
    ),
    ...(report.duplicates ? [number(report.duplicates) + ' repeated responses excluded.'] : []),
    'Only recorded counts are summed. A dash means unavailable.',
  ].join('\n');
}

export function usageHtml(report: UsageSummary, scope: 'project' | 'workspace' = 'project') {
  const { totals: t, byTask, rows, ratesPerMillionUSD: rates } = report;
  const heading = scope === 'workspace' ? 'Workspace usage' : 'Project usage';
  const rate = (value: number | null) => (value === null ? '—' : '$' + value);
  const reuse = (t.reused ?? 0) + (t.parsed ?? 0);
  const metric = (name: string, value: string, note: string) =>
    `<article><span>${name}</span><strong>${value}</strong><small>${note}</small></article>`;
  const activity = rows
    .slice(0, 50)
    .map(
      (row) => `<tr>
    <td><b>${title(row.task)}</b><small>${[row.app, row.feature, row.provider, row.model]
      .filter(Boolean)
      .map((name) => escapeLabel(name!))
      .join(' · ')}</small><small>${timestamp(row.at)} UTC</small></td>
    <td data-name="Bytes">${number(row.bytes)}</td>
    <td data-name="Est. tokens">${number(row.estimatedTokens)}</td>
    <td data-name="Input / cached / output">${number(row.input)} / ${number(row.cached)} / ${number(row.output)}</td>
    <td data-name="Time">${row.elapsedMs === null ? '—' : number(row.elapsedMs) + ' ms'}</td>
    <td data-name="Cost">${money(row.costUSD)}</td>
  </tr>`,
    )
    .join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<link rel="icon" href="${srijikaMarkUri}">
<title>${heading} · Srijika Studio</title><style>${reportCss}</style></head>
<body><header><div><b><img src="${srijikaMarkUri}" width="32" height="32" alt="">Srijika Studio</b><span class="tag">Local report</span></div></header>
<main><h1>${heading}</h1>
<p>${t.count ? number(t.count) + ' records · Latest entry ' + timestamp(rows[0]!.at) + ' UTC' : 'No usage recorded yet.'}</p>
${
  !t.count
    ? `<article><h2>Start with a project lookup</h2><p>Use <code>srijika context &lt;selector&gt; --record</code> to save counters locally, then generate this report again.</p></article>`
    : `
<section class="metrics">
${metric('Estimated tokens', number(t.estimatedTokens), number(t.bytes) + ' recorded bytes')}
${metric('Elapsed time', t.elapsedMs === null ? '—' : number(t.elapsedMs) + ' ms', 'Recorded tasks')}
${metric('Source reuse', reuse ? Math.round((100 * (t.reused ?? 0)) / reuse) + '%' : '—', number(t.reused) + ' reused · ' + number(t.parsed) + ' parsed')}
${metric('Cost', money(t.costUSD), t.unpriced ? t.unpriced + ' entries missing data' : t.reportedUSD === null ? 'USD at supplied rates' : t.estimatedCostUSD === null ? 'Provider-reported USD' : 'Reported and estimated USD')}
</section>
<section class="split">
<article><h2>Activity by task</h2>
<div class="line labels"><span>Task</span><span>Records</span><span>Elapsed</span><span>Cost</span></div>
${byTask.map((row) => `<div class="line"><b>${title(row.task)}</b><span><em style="width:${(100 * row.count) / t.count}%"></em>${row.count}</span><span>${row.elapsedMs === null ? '—' : number(row.elapsedMs) + ' ms'}</span><span>${money(row.costUSD)}</span></div>`).join('')}
</article>
<article><h2>Measured tokens</h2>
<div class="line labels"><span>Type</span><span>Tokens</span><span>USD / 1M</span></div>
${(['input', 'cached', 'output'] as const).map((key) => `<div class="line"><b>${title(key)}</b><span>${number(t[key])}</span><span>${rate(rates[key])}</span></div>`).join('')}
<p>Total input including cached · ${number(t.totalInput)}<br>Reasoning within output · ${number(t.reasoning)}</p>
</article></section>
${dataTables(report, number, money)}
<article class="history"><h2>Recent activity</h2>
<table><thead><tr><th>Task</th><th>Bytes</th><th>Est. tokens</th><th>Input / cached / output</th><th>Time</th><th>Cost</th></tr></thead><tbody>${activity}</tbody></table>
${rows.length > 50 ? '<p>Showing 50 entries. Use --json for full history.</p>' : ''}</article>
<p>Provider-reported cost · ${money(t.reportedUSD)} &nbsp; Rate estimate · ${money(t.estimatedCostUSD)}</p>
${report.duplicates ? '<p>' + number(report.duplicates) + ' repeated responses excluded.</p>' : ''}
<p>Input excludes cached tokens. Total input includes them. Estimates use one token per three UTF-8 bytes, rounded up per unmeasured record. Groups use available labels. Totals sum available counts. A dash means unavailable.</p>`
}
</main></body></html>`;
}
