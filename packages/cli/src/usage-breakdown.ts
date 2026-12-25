import type { UsageSummary } from './usage-summary.js';

export function breakdowns(report: UsageSummary) {
  return [
    { label: 'Application', rows: report.byApp },
    { label: 'Feature', rows: report.byFeature },
    { label: 'Provider', rows: report.byProvider },
    { label: 'Model', rows: report.byModel },
  ].filter((group) => group.rows.length);
}

export function escapeLabel(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function dataTables(
  report: UsageSummary,
  number: (n: number | null) => string,
  money: (n: number | null) => string,
) {
  const groups = breakdowns(report);
  if (!groups.length) return '';
  return (
    '<section class="dimensions">' +
    groups
      .map(({ label, rows }) => {
        const heading = label === 'Application' ? 'Applications' : label + 's';
        const body = rows
          .slice(0, 50)
          .map(
            (row) => `<tr>
      <td><b>${escapeLabel(row.name)}</b><small>${number(row.count)} ${row.count === 1 ? 'record' : 'records'}</small></td>
      <td data-name="Est. tokens">${number(row.estimatedTokens)}</td>
      <td data-name="Total input">${number(row.totalInput)}</td>
      <td data-name="Cached">${number(row.cached)}</td>
      <td data-name="Output">${number(row.output)}</td>
      <td data-name="Cost">${money(row.costUSD)}</td>
    </tr>`,
          )
          .join('');
        const more =
          rows.length > 50 ? '<p>Showing 50 entries. Use --json for every label.</p>' : '';
        return `<article><h2>${heading}</h2><table>
      <thead><tr><th>${label}</th><th>Est. tokens</th><th>Total input</th><th>Cached</th><th>Output</th><th>Cost</th></tr></thead>
      <tbody>${body}</tbody></table>${more}</article>`;
      })
      .join('') +
    '</section>'
  );
}
