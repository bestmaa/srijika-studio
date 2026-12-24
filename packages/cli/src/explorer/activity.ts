import type { GoalDashboard, GoalDashboardRow, DashboardAmounts } from '@srijika/developer-engine';

export function renderActivity(
  panel: HTMLElement,
  report: GoalDashboard,
  back: () => void,
  next: () => void,
) {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', value = '') => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    node.textContent = value;
    return node;
  };
  const words = (v: string) => v.replaceAll('-', ' ').replace(/^./, (c) => c.toUpperCase());
  const display = (n: number | null, unit = '') =>
    n === null ? 'Unavailable' : n.toLocaleString('en-US', { maximumFractionDigits: 3 }) + unit;
  const size = (n: number | null) =>
    n !== null && n >= 1048576 ? display(n / 1048576, ' MiB') : display(n, ' B');
  const badge = (state: string) => el('span', 'state ' + state, words(state));
  function metric(title: string, amount: string, detail: string, key: string) {
    const card = el('section', 'metric');
    const value = el('strong', '', amount);
    value.dataset['total'] = key;
    card.append(el('h3', '', title), value, el('span', 'hint', detail));
    return card;
  }
  function datum(name: string, value: string) {
    const pair = el('div', 'datum');
    pair.append(el('dt', '', name), el('dd', '', value));
    return pair;
  }
  function usage(name: string, values?: DashboardAmounts) {
    const list = el('dl', 'usage');
    list.append(
      datum('Duration', display(values?.durationMs ?? null, ' ms')),
      datum('Tokens', display(values?.tokens ?? null)),
      datum('Cost in micros', display(values?.costMicros ?? null)),
    );
    const col = el('section', 'usage-col');
    col.append(el('h3', '', name), list);
    return col;
  }
  function task(row: GoalDashboardRow, index: number) {
    const item = el('details', 'task');
    const summary = el('summary', 'task-grid');
    const title = el('span', 'task-name');
    title.append(
      el('strong', '', 'Task ' + String(index + 1).padStart(2, '0')),
      el('small', '', row.id),
    );
    const verified = row.criteria.filter((c) => c === 'tested' || c === 'manual').length;
    const state = el('span', 'state-pair');
    state.append(badge(row.state));
    if (row.stale && row.state !== 'stale') state.append(badge('stale'));
    const count = el('span', 'task-count', verified + ' / ' + row.criteria.length);
    const hint = row.next === 'none' ? 'No action' : words(row.next);
    const main = el('div', 'item-body');
    summary.append(
      title,
      state,
      count,
      el('span', 'task-next', hint),
      el('span', 'task-time', display(row.elapsedMs, ' ms')),
      el('span', 'expand', '›'),
    );
    const checks = el('div', 'checks');
    for (const [kind, status] of Object.entries(row.verification)) {
      const evidence = el('div', 'evidence');
      evidence.append(el('span', '', words(kind)), badge(status));
      checks.append(evidence);
    }
    const info = el('dl', 'facts');
    const owner = row.ownership;
    info.append(
      datum('Next step', hint),
      datum(
        'Edit claims',
        owner.state === 'unknown'
          ? 'Unavailable'
          : owner.state === 'unclaimed'
            ? 'Unclaimed'
            : owner.paths + ' · ' + owner.kinds.map(words).join(', '),
      ),
      datum('Elapsed', display(row.elapsedMs, ' ms')),
      datum('Task storage', size(row.storageBytes)),
      datum('Failed checks', display(row.failedChecks)),
      datum(
        'Linked issue',
        row.issue ? '#' + row.issue.number + ' · ' + words(row.issue.state) : 'Unavailable',
      ),
    );
    const criteria = el('div', 'criteria');
    criteria.append(el('h3', '', 'Criteria'));
    for (const [i, state] of row.criteria.entries())
      criteria.append(el('span', '', String(i + 1) + ' · ' + words(state)));
    const errors = row.errors.map((e) => words(e.kind) + ' × ' + e.count);
    const costs = el('div', 'costs');
    if (row.usage)
      costs.append(
        usage('Measured usage', row.usage.measured),
        usage('Estimated usage', row.usage.estimated),
      );
    else
      costs.append(
        el('p', 'hint', 'Usage unavailable. No measured or estimated usage for this task.'),
      );
    main.append(
      checks,
      info,
      criteria,
      el('p', 'errors', 'Failure history · ' + (errors.join('  /  ') || 'No recorded failures')),
      costs,
    );
    item.append(summary, main);
    return item;
  }
  const { totals: t, storage, performance: stats } = report;
  const content = el('div', 'report');
  const intro = el('div', 'spread');
  const heading = el('div');
  heading.append(
    el('h1', '', 'Project activity'),
    el('p', 'hint', 'Local tasks and verification for the current checkout.'),
  );
  intro.append(heading, el('code', 'revision', 'Revision ' + report.revision.slice(0, 9)));
  const cards = el('div', 'metrics');
  cards.append(
    metric('Tasks', display(t.goals), display(t.criteria) + ' criteria', 'goals'),
    metric(
      'Verified criteria',
      display(t.verified),
      t.tested + ' tested · ' + t.manual + ' manual',
      'verified',
    ),
    metric(
      'Remaining',
      display(t.remaining),
      t.stale + ' stale · ' + t.cancelled + ' cancelled',
      'remaining',
    ),
    metric(
      'Artifact storage',
      size(storage?.bytes ?? null),
      storage ? storage.artifacts + ' tracked artifacts' : 'No inventory available',
      'storage',
    ),
  );
  const board = el('section', 'box task-board');
  const header = el('div', 'bar');
  header.append(
    el('h2', '', 'Task details'),
    el(
      'span',
      'hint',
      t.goals
        ? report.offset + 1 + '–' + (report.offset + report.rows.length) + ' of ' + t.goals
        : 'No tasks yet',
    ),
  );
  board.append(header);
  if (report.rows.length) {
    const captions = el('div', 'task-grid captions');
    for (const text of ['Task', 'Status', 'Verified', 'Next step', 'Elapsed', ''])
      captions.append(el('span', '', text));
    board.append(captions);
    for (const [index, row] of report.rows.entries())
      board.append(task(row, report.offset + index));
  } else
    board.append(
      el('p', 'empty', 'No visible tasks. Create a project goal in the CLI, then refresh.'),
    );
  if (report.offset || report.nextOffset !== null) {
    const buttons = el('div', 'pager');
    for (const [name, disabled, action] of [
      ['Previous', report.offset === 0, back],
      ['Next', report.nextOffset === null, next],
    ] as const) {
      const button = el('button', 'tool', name);
      button.disabled = disabled;
      button.onclick = action;
      buttons.append(button);
    }
    board.append(buttons);
  }
  const compare = el('section', 'box compare');
  compare.append(el('h2', '', 'Comparable runs'));
  if (stats) {
    const meta =
      words(stats.kind) +
      ' · ' +
      words(stats.runtime) +
      ' · ' +
      (stats.physical ? 'Physical' : 'Non-physical') +
      ' · ' +
      stats.samples +
      ' samples';
    const values = el('dl', 'usage');
    values.append(
      datum('Median', display(stats.medianMs, ' ms')),
      datum('95th percentile', display(stats.p95Ms, ' ms')),
      datum('Maximum', display(stats.maxMs, ' ms')),
    );
    compare.append(el('p', 'hint', meta), values);
  } else
    compare.append(
      el(
        'p',
        'hint',
        'No comparison available. This page needs at least two successful runs of the same workload in a matching environment.',
      ),
    );
  content.append(
    intro,
    cards,
    board,
    compare,
    el(
      'p',
      'privacy',
      'Task names and source paths stay private. Expand a task to see its checks and usage. Missing evidence stays unavailable.',
    ),
  );
  panel.replaceChildren(content);
}

export const activityStyles = `
#dashboard{flex:1;min-height:0;padding:0 var(--gap);outline:0}
.report{max-width:1150px;margin:0 auto;padding:36px 0 28px;font-variant-numeric:tabular-nums}
.hint,.privacy,.errors,.revision,.task-name small{color:var(--muted);font-size:13px}
.report p.hint{margin-top:7px}
.revision{background:#e9ebf4;padding:6px 10px;border-radius:6px;font-size:12px;white-space:nowrap}
.metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px;margin-top:25px}
.metric{border:1px solid var(--rule);border-radius:13px;display:grid;background:white;padding:18px 20px;gap:4px;overflow-wrap:anywhere}
.metric strong{font-size:26px;letter-spacing:-.035em}
.metric:nth-child(2) strong{color:#087959}
.metric:nth-child(3) strong{color:var(--accent)}
.task-grid{display:grid;align-items:center;gap:14px;grid-template-columns:minmax(202px,1.3fr) 1fr .7fr 1.2fr 1fr 16px;padding:13px 22px}
.task-grid.captions{background:#f9fafc}
summary{list-style:none;cursor:pointer}
summary::-webkit-details-marker{display:none}
summary:focus-visible{outline:3px solid var(--accent);outline-offset:-3px}
.task,.pager{border-top:1px solid var(--rule)}
.task[open] summary,.task summary:hover{background:#f7f8ff}
.task-name{display:grid;gap:3px}
.task-name small{font:11px ui-monospace,Consolas,monospace}
.task-next,.task-time,.task-count,.item-body{font-size:13px}
.task-next,.task-time{color:var(--muted)}
.state-pair{display:flex;gap:4px;flex-wrap:wrap}
.state{border-radius:6px;background:#eef1f6;color:#53617b;font-weight:600;font-size:12px;padding:3px 8px;width:max-content}
.state.verified{color:#006145;background:#dff7ef}
.state.active{color:#4740b0;background:var(--pale)}
.state.blocked,.state.skipped,.state.stale{color:#855100;background:#fff1d4}
.state.failed{color:#ac2236;background:#ffe6e9}
.expand{font-size:22px;color:var(--muted);text-align:center}
.task[open] .expand{transform:rotate(90deg)}
.item-body{padding:15px 22px 20px;background:#fcfcff}
.checks,.facts,.costs,.usage{display:grid;gap:12px;grid-template-columns:repeat(4,minmax(0,1fr))}
.evidence{display:flex;align-items:center;gap:8px;justify-content:space-between;flex-wrap:wrap;border:1px solid var(--rule);padding:12px;border-radius:9px;background:white}
.facts,.usage{grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin:19px 0}
.datum{display:grid;align-content:start;gap:4px}
.datum dt{color:var(--muted);font-size:12px}
.datum dd{margin:0;font-weight:550;overflow-wrap:anywhere}
.costs>.hint{grid-column:1/-1}.costs{grid-template-columns:1fr 1fr;gap:20px;padding-top:17px;border-top:1px solid var(--rule)}
.usage{margin:10px 0 0;gap:8px}
.criteria,.pager{display:flex;gap:12px;flex-wrap:wrap;align-items:center}
.errors{margin:12px 0 17px}
.pager{justify-content:flex-end;padding:14px 22px}
.compare{padding:18px 22px}
.privacy{margin:16px 6px}
@media(max-width:900px){.task-grid{grid-template-columns:182px 1fr 62px 1fr 15px;gap:8px}.task-grid>:nth-child(5){display:none}.costs{grid-template-columns:1fr}.checks,.metrics{grid-template-columns:1fr 1fr}}
@media(max-width:760px){
 #dashboard{padding:0 14px}.report{padding-top:20px}.report>.spread{align-items:start;flex-direction:column;gap:9px}.metrics{margin-top:16px;gap:9px}.metric{padding:11px}.metric strong{font-size:22px}.metric .hint,.task-name small{font-size:11px}
 .task-grid{grid-template-columns:minmax(0,1fr) auto 16px;padding:12px}.task-grid>:nth-child(3),.task-grid>:nth-child(4){display:none}.item-body,.compare{padding:12px}.task-name small{overflow-wrap:anywhere}.facts,.checks{grid-template-columns:1fr 1fr;gap:8px}.evidence{padding:9px;align-items:start;flex-direction:column}.usage{font-size:12px}.usage dt{font-size:11px}.usage-col{min-width:0}.state-pair{flex-direction:column}.task-grid.captions{display:none}
}
`;
