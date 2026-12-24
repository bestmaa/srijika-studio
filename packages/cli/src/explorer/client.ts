import type { renderActivity } from './activity.js';
import type { GoalDashboard } from '@srijika/developer-engine';
import type { ExplorerGraph, ExplorerRow, ExplorerLink } from './server-model.js';

export function mountExplorer(render: typeof renderActivity) {
  const by = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const ui = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', label = '') => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (label) el.textContent = label;
    return el;
  };
  const svg = 'http://www.w3.org/2000/svg';
  function icon(name: string) {
    const shape = document.createElementNS(svg, 'svg'),
      use = document.createElementNS(svg, 'use');
    use.setAttribute('href', '#' + name);
    shape.setAttribute('aria-hidden', 'true');
    shape.append(use);
    return shape;
  }
  function btn(cls: string, label: string, action: () => void) {
    const b = ui('button', cls, label);
    b.type = 'button';
    b.onclick = action;
    return b;
  }
  function note(message: string) {
    const n = by('notice');
    n.hidden = !message;
    n.textContent = message;
  }
  async function request<T>(route: string, data?: unknown) {
    const response = await fetch('./' + route, {
      method: data ? 'POST' : 'GET',
      cache: 'no-store',
      credentials: 'omit',
      headers: { 'X-Srijika-View': '1', ...(data ? { 'Content-Type': 'application/json' } : {}) },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    if (!response.ok) throw new Error('Local view unavailable.');
    return (await response.json()) as T;
  }
  const search = by<HTMLInputElement>('find'),
    app = by<HTMLSelectElement>('app'),
    kind = by<HTMLSelectElement>('kind');
  const rows = new Map<string, ExplorerRow>();
  let selection = '',
    direction = 'both',
    trace = 'impact',
    revision = '',
    editor = false,
    incomplete = false,
    stale = false,
    limit = 60,
    page = 14,
    history: string[] = [];
  const previous = new Map<string, { from: string; link: ExplorerLink }[]>();
  const observed = new Set<string>();
  function updateLinks(data: ExplorerGraph, changed: Set<string>) {
    if (data.base === null) {
      rows.clear();
      previous.clear();
    } else {
      const targets = new Set<string>();
      for (const id of changed) {
        for (const link of rows.get(id)?.links ?? []) targets.add(link.to);
      }
      for (const to of targets) {
        const keep = previous.get(to)?.filter((edge) => !changed.has(edge.from));
        if (keep?.length) previous.set(to, keep);
        else previous.delete(to);
      }
    }
    for (const id of data.removed) rows.delete(id);
    const buckets = new Set<string>();
    for (const row of data.rows) {
      rows.set(row.id, row);
      for (const link of row.links) {
        const values = previous.get(link.to) ?? [];
        values.push({ from: row.id, link });
        previous.set(link.to, values);
        buckets.add(link.to);
      }
    }
    for (const id of buckets) previous.get(id)?.sort((a, b) => a.from.localeCompare(b.from));
  }
  const label = (key: string) => key.replace(/^./, (c) => c.toUpperCase());
  function category(row: ExplorerRow) {
    if (['route', 'operation', 'request', 'contract'].includes(row.kind)) return 'api';
    if (['database', 'migration'].includes(row.kind)) return 'database';
    if (['field', 'test'].includes(row.kind)) return row.kind;
    if (['uncertain', 'external'].includes(row.kind)) return 'alert';
    if (['root', 'resource', 'export'].includes(row.kind)) return 'cube';
    return 'source';
  }
  function mark(row: ExplorerRow) {
    const type = category(row),
      badge = ui('span', 'mark ' + type);
    badge.append(icon(type));
    return badge;
  }
  function fill(el: HTMLSelectElement, all: string, values: Set<string>) {
    const old = el.value;
    el.replaceChildren(
      new Option(all, ''),
      ...[...values].sort().map((s) => new Option(label(s), s)),
    );
    if (values.has(old)) el.value = old;
  }
  function activate(id: string, remember = true) {
    if (!rows.has(id)) return;
    if (remember && id !== selection && selection) history = [...history.slice(-19), selection];
    selection = id;
    page = 14;
    for (const entry of document.querySelectorAll<HTMLButtonElement>('.entry'))
      entry.setAttribute('aria-current', String(entry.dataset['row'] === id));
    details();
    by('heading').focus({ preventScroll: true });
    if (window.innerWidth <= 760) by('heading').scrollIntoView({ block: 'start' });
    else document.querySelector('main')?.scrollTo(0, 0);
  }
  function match() {
    const target = search.value.trim().toLowerCase();
    return [...rows.values()].filter(
      (row) =>
        (!app.value || app.value === row.app) &&
        (!kind.value || kind.value === row.kind) &&
        (!target ||
          [row.label, row.app, row.id, row.kind, row.owner, row.location.file].some((s) =>
            s.toLowerCase().includes(target),
          )),
    );
  }
  function list() {
    const items = match(),
      root = by('results');
    by('total').textContent = String(items.length);
    const fragment = document.createDocumentFragment();
    let group = '';
    for (const row of items
      .sort((a, b) => a.app.localeCompare(b.app) || a.label.localeCompare(b.label))
      .slice(0, limit)) {
      if (group !== row.app) {
        group = row.app;
        fragment.append(ui('h3', '', group));
      }
      const item = btn('entry', '', () => activate(row.id));
      item.dataset['row'] = row.id;
      item.title = row.id;
      item.setAttribute('aria-label', row.label + ' · ' + row.kind + ' · ' + row.id);
      item.setAttribute('aria-current', String(selection === row.id));
      const title = ui('span', 'clip', row.label);
      item.append(mark(row), title, ui('small', '', row.kind));
      fragment.append(item);
    }
    if (!items.length) fragment.append(ui('p', 'empty', 'No matches. Try another app or type.'));
    else if (items.length > limit)
      fragment.append(
        btn('more', 'Show more', () => {
          const next = limit;
          limit += 60;
          list();
          root.querySelectorAll<HTMLButtonElement>('.entry')[next]?.focus();
        }),
      );
    root.replaceChildren(fragment);
  }
  function source(row: ExplorerRow) {
    const place = row.location,
      where = place.file + ':' + place.line + ':' + place.column;
    const controls = ui('div', 'source-controls');
    const copy = btn('tool', 'Copy location', () => {
      if (!navigator.clipboard) return note('Select and copy the source location below.');
      void navigator.clipboard.writeText(where).then(
        () => {
          copy.textContent = 'Copied';
        },
        () => note('Select and copy the source location below.'),
      );
    });
    copy.disabled = stale;
    copy.prepend(icon('copy'));
    copy.title = where;
    controls.append(copy);
    if (editor) {
      const open = btn('tool', 'Open in editor', () => {
        open.disabled = true;
        void request<{ status: string }>('open', { id: row.id, revision })
          .then((result) => {
            if (result.status === 'stale') {
              stale = true;
              details();
            }
            note(
              result.status === 'opened'
                ? 'Opened in editor.'
                : 'Editor request ' + result.status + '. Refresh before trying again.',
            );
          })
          .catch(() => note('Editor unavailable.'))
          .finally(() => {
            open.disabled = stale;
          });
      });
      open.disabled = stale;
      controls.append(open);
    }
    return controls;
  }
  function heading(row: ExplorerRow) {
    const title = by('heading'),
      crumb = ui('div', 'crumb');
    const back = btn('back', '', () => {
      const id = history.pop();
      if (id) activate(id, false);
    });
    back.append(icon('next'));
    back.setAttribute('aria-label', 'Previous selection');
    back.disabled = !history.length;
    crumb.append(
      back,
      ui('span', '', row.app),
      icon('next'),
      ui('span', 'clip', row.id.split('::').at(-1) ?? row.kind),
    );
    const body = ui('div', 'headline'),
      text = ui('div', 'title'),
      name = ui('h1', '', row.label);
    const tag = ui('span', 'tag', label(row.kind));
    text.append(name, tag);
    body.append(text, source(row));
    const path = ui('div', 'path');
    path.append(
      icon('source'),
      document.createTextNode(
        row.location.file + ':' + row.location.line + ':' + row.location.column,
      ),
    );
    path.title = 'Owner · ' + row.owner;
    const owner = ui('span', 'owner', 'Owner · ' + row.owner);
    title.replaceChildren(crumb, body, path, owner);
  }
  interface LinkView {
    row: ExplorerRow;
    link: ExplorerLink;
  }
  function card(row: ExplorerRow, center: boolean, link?: ExplorerLink) {
    const node = btn('tile' + (center ? ' primary' : ''), '', () => activate(row.id));
    const text = ui('span', 'tile-title');
    text.append(ui('strong', 'clip', row.label), ui('small', 'clip', row.app + ' · ' + row.kind));
    node.append(mark(row), text);
    if (center) {
      node.disabled = true;
      node.setAttribute('aria-current', 'true');
    }
    if (link && link.certainty !== 'observed') node.classList.add('tentative');
    node.title = (link ? link.reason + ' · ' + link.certainty + '\n' : '') + row.id;
    return node;
  }
  function draw(row: ExplorerRow) {
    const box = by('canvas'),
      edges = document.createElementNS(svg, 'svg');
    edges.classList.add('wires');
    edges.setAttribute('aria-hidden', 'true');
    const uses: LinkView[] = [],
      callers: LinkView[] = [];
    for (const link of row.links) {
      const to = rows.get(link.to);
      if (to) uses.push({ row: to, link });
    }
    for (const edge of previous.get(row.id) ?? []) {
      const from = rows.get(edge.from);
      if (from) callers.push({ row: from, link: edge.link });
    }
    const stack = ui('div', 'stack center'),
      selected = card(row, true);
    stack.append(ui('h3', '', 'Selected'), selected);
    function column(items: LinkView[], side: 'in' | 'out') {
      const col = ui('div', 'stack ' + side);
      const choices = Array.from(new Map(items.map((item) => [item.row.id, item])).values());
      col.append(ui('h3', '', (side === 'in' ? 'Used by' : 'Uses') + ' · ' + choices.length));
      if (!choices.length) col.append(ui('span', 'none', 'No direct links'));
      for (const choice of choices.slice(0, 4)) col.append(card(choice.row, false, choice.link));
      if (choices.length > 4)
        col.append(
          btn('more', 'All ' + choices.length + ' links', () => {
            trace = side;
            page = 14;
            paths(row);
            by('paths').scrollIntoView({ block: 'nearest' });
          }),
        );
      return col;
    }
    box.className = direction;
    box.replaceChildren(edges);
    if (direction !== 'in') box.append(column(uses, 'out'));
    box.append(stack);
    if (direction !== 'out') box.append(column(callers, 'in'));
    requestAnimationFrame(wire);
  }
  function wire() {
    if (window.innerWidth <= 760) return;
    const canvas = by('canvas'),
      wires = canvas.querySelector('.wires'),
      primary = canvas.querySelector('.primary');
    if (!wires || !primary) return;
    const origin = canvas.getBoundingClientRect(),
      center = primary.getBoundingClientRect();
    wires.replaceChildren();
    for (const el of canvas.querySelectorAll('.tile:not(.primary)')) {
      const box = el.getBoundingClientRect(),
        before = box.left < center.left;
      const x1 = (before ? box.right : center.right) - origin.left,
        y1 = (before ? box.top + box.height / 2 : center.top + center.height / 2) - origin.top;
      const x2 = (before ? center.left : box.left) - origin.left,
        y2 = (before ? center.top + center.height / 2 : box.top + box.height / 2) - origin.top;
      const p = document.createElementNS(svg, 'path'),
        m = (x1 + x2) / 2;
      p.setAttribute(
        'd',
        'M' + x1 + ' ' + y1 + ' C' + m + ' ' + y1 + ' ' + m + ' ' + y2 + ' ' + x2 + ' ' + y2,
      );
      if (el.classList.contains('tentative')) p.setAttribute('stroke-dasharray', '4 4');
      wires.append(p);
      for (const [x, y] of [
        [x1, y1],
        [x2, y2],
      ] as const) {
        const dot = document.createElementNS(svg, 'circle');
        dot.setAttribute('r', '3.5');
        dot.setAttribute('cx', String(x));
        dot.setAttribute('cy', String(y));
        wires.append(dot);
      }
    }
  }
  function paths(row: ExplorerRow) {
    const root = by('paths'),
      fragment = document.createDocumentFragment();
    observed.clear();
    observed.add(row.id);
    for (const link of row.links) observed.add(link.to);
    for (const edge of previous.get(row.id) ?? []) observed.add(edge.from);
    const entries: { node: ExplorerRow; via: string; depth: number; chain: string }[] = [];
    function add(node: ExplorerRow, via: string, depth: number, chain: string) {
      entries.push({ node, via, depth, chain });
    }
    if (trace === 'unknown') {
      for (const item of rows.values())
        if (
          item.kind === 'uncertain' ||
          item.kind === 'external' ||
          item.links.some((link) => link.certainty === 'unknown')
        )
          add(item, 'Review locally', 0, item.id);
    } else if (trace === 'out' || trace === 'in') {
      const outgoing = trace === 'out';
      const direct = outgoing
        ? row.links.map((link) => ({ from: link.to, link }))
        : (previous.get(row.id) ?? []);
      for (const { from, link } of direct) {
        const node = rows.get(from);
        if (node) add(node, link.reason, 1, node.id);
      }
    } else {
      const seen = new Set([row.id]),
        queue = [{ id: row.id, depth: 0, chain: row.label }];
      for (const origin of queue) {
        for (const { from, link } of previous.get(origin.id) ?? []) {
          if (seen.has(from)) continue;
          const item = rows.get(from);
          if (!item) continue;
          seen.add(from);
          observed.add(from);
          const depth = origin.depth + 1;
          const text = item.label === '.' ? item.app + ' exports' : item.label;
          const chain = origin.chain.length > 450 ? '… → ' + text : origin.chain + ' → ' + text;
          queue.push({ id: from, depth, chain });
          if (trace !== 'tests' || item.kind === 'test') add(item, link.reason, depth, chain);
        }
      }
    }
    for (const b of by('traces').querySelectorAll('button'))
      b.setAttribute('aria-pressed', String(b.value === trace));
    const title =
      trace === 'out'
        ? 'dependencies'
        : trace === 'in'
          ? 'callers'
          : trace === 'unknown'
            ? 'workspace items'
            : 'reachable items';
    by('summary').textContent =
      entries.length + ' ' + (entries.length === 1 ? title.replace(/s$/, '') : title);
    const toTest = entries.find((item) => item.node.kind === 'test');
    if (toTest && trace === 'tests') {
      const lineage = ui('div', 'lineage');
      lineage.append(ui('h3', '', 'Path to ' + toTest.node.label), ui('p', '', toTest.chain));
      fragment.append(lineage);
    }
    if (!entries.length)
      fragment.append(
        ui(
          'div',
          'empty',
          trace === 'unknown'
            ? 'No visible unresolved links.'
            : 'No matching connections in this revision.',
        ),
      );
    if (entries.length) {
      const header = ui('div', 'line captions');
      for (const col of ['Dependency', 'Application', 'Connection', 'Distance', ''])
        header.append(ui('span', '', col));
      fragment.append(header);
    }
    for (const { node, via, depth, chain } of entries.slice(0, page)) {
      const item = btn('line', '', () => activate(node.id));
      item.title = chain;
      const name = ui('span', 'line-name');
      name.append(mark(node), ui('strong', 'clip', node.label));
      item.append(
        name,
        ui('span', 'clip', node.app),
        ui('span', 'clip', via),
        ui('span', 'steps', depth ? String(depth) + (depth === 1 ? ' hop' : ' hops') : '—'),
        icon('next'),
      );
      fragment.append(item);
    }
    if (entries.length > page)
      fragment.append(
        btn('more', 'Show more', () => {
          const next = page;
          page += 24;
          paths(row);
          root.querySelectorAll<HTMLButtonElement>('button.line')[next]?.focus();
        }),
      );
    root.replaceChildren(fragment);
  }
  function details() {
    const row = rows.get(selection);
    if (!row) {
      by('heading').replaceChildren(ui('h1', '', 'Select a workspace item'));
      by('canvas').replaceChildren(
        ui('p', 'empty', 'Choose an item from Explorer to see its connections.'),
      );
      by('paths').replaceChildren();
      by('summary').textContent = '';
      return;
    }
    heading(row);
    draw(row);
    paths(row);
  }
  function filter() {
    limit = 60;
    list();
    by('results').scrollTop = 0;
  }
  search.oninput = filter;
  app.onchange = filter;
  kind.onchange = filter;
  for (const group of ['modes', 'traces']) {
    const controls = by(group).querySelectorAll('button');
    for (const b of controls)
      b.onclick = () => {
        for (const sibling of controls) sibling.setAttribute('aria-pressed', String(b === sibling));
        const row = rows.get(selection);
        if (group === 'modes') {
          direction = b.value;
          if (row) draw(row);
        } else {
          page = 14;
          trace = b.value;
          if (row) paths(row);
        }
      };
  }
  document.addEventListener('keydown', (e) => {
    if (by('explore').hidden || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === '/' && e.target !== search) {
      e.preventDefault();
      search.focus();
      search.select();
    }
    if (e.key === 'Escape' && search.value) {
      search.value = '';
      filter();
      search.focus();
    }
    const item =
      e.target === search ||
      (e.target instanceof HTMLElement && e.target.classList.contains('entry'));
    if (!item) return;
    const options = Array.from(by('results').querySelectorAll<HTMLButtonElement>('.entry'));
    const index = options.findIndex((b) => b === e.target);
    if (e.key === 'Enter' && e.target === search) {
      e.preventDefault();
      options[0]?.click();
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = index + (e.key === 'ArrowDown' ? 1 : -1);
      if (next < 0) search.focus();
      else if (next === options.length)
        by('results').querySelector<HTMLButtonElement>('.more')?.click();
      else options[next]?.focus();
    }
  });
  async function refresh() {
    const reload = by<HTMLButtonElement>('reload');
    if (reload.disabled) return;
    reload.disabled = true;
    try {
      const data = await request<ExplorerGraph>('graph?base=' + revision);
      if (data.base !== null && data.base !== revision) throw new Error();
      const initial = !revision;
      const changed = new Set([...data.removed, ...data.rows.map((row) => row.id)]);
      const visible = (row: ExplorerRow | undefined) =>
        !!row && (!app.value || app.value === row.app) && (!kind.value || kind.value === row.kind);
      const refreshResults =
        data.base === null ||
        [...changed].some((id) => visible(rows.get(id))) ||
        data.rows.some(visible);
      const refreshDetails =
        data.base === null ||
        history.some((id) => changed.has(id)) ||
        stale ||
        editor !== data.editor ||
        trace === 'unknown' ||
        [...changed].some((id) => observed.has(id)) ||
        data.rows.some((row) => row.links.some((link) => observed.has(link.to)));
      updateLinks(data, changed);
      editor = data.editor;
      revision = data.revision;
      stale = false;
      incomplete = data.requiresFullVerification;
      const removed = selection && !rows.has(selection);
      if (removed) selection = '';
      history = history.filter((id) => rows.has(id));
      const apps = new Set<string>(),
        kinds = new Set<string>();
      for (const row of rows.values()) {
        apps.add(row.app);
        kinds.add(row.kind);
      }
      const filterRemoved =
        (app.value && !apps.has(app.value)) || (kind.value && !kinds.has(kind.value));
      fill(app, 'All apps', apps);
      fill(kind, 'All types', kinds);
      let missing = false;
      if (initial) {
        const all = [...rows.values()];
        const chosen = new URLSearchParams(location.search).get('node');
        if (chosen) window.history.replaceState(null, '', location.pathname);
        missing = !!chosen && !rows.has(chosen);
        selection = chosen
          ? missing
            ? ''
            : chosen
          : (all
              .filter((r) => r.kind === 'field')
              .sort(
                (a, b) => (previous.get(b.id)?.length ?? 0) - (previous.get(a.id)?.length ?? 0),
              )[0]?.id ??
            all[0]?.id ??
            '');
      }
      const status = by('version');
      status.replaceChildren(
        ui('span', 'dot'),
        ui('span', '', apps.size + ' apps'),
        ui('code', '', revision.slice(0, 9)),
      );
      note(
        [
          missing ? 'Selection unavailable. Choose a visible item.' : '',
          removed ? 'Selection removed. Choose another item.' : '',
          incomplete ? 'Some links need full verification.' : '',
          data.withheld
            ? data.withheld + (data.withheld === 1 ? ' item withheld.' : ' items withheld.')
            : '',
        ]
          .filter(Boolean)
          .join(' '),
      );
      if (refreshResults || filterRemoved) list();
      if (refreshDetails || removed) details();
      if (initial) {
        const el = by('results').querySelector<HTMLElement>('[aria-current=true]');
        if (el)
          by('results').scrollTop = Math.max(
            0,
            el.offsetTop - by('results').offsetTop - 2 * el.offsetHeight - 4,
          );
      }
    } catch {
      stale = true;
      editor = false;
      rows.clear();
      history = [];
      previous.clear();
      observed.clear();
      revision = '';
      selection = '';
      app.replaceChildren();
      kind.replaceChildren();
      search.value = '';
      by('version').textContent = 'Unavailable';
      list();
      details();
      note('Graph unavailable. Select a registered workspace and refresh.');
    } finally {
      reload.disabled = false;
    }
  }
  const tab = by<HTMLButtonElement>('tasks'),
    graph = by<HTMLButtonElement>('architecture'),
    panel = by('dashboard'),
    reload = by<HTMLButtonElement>('reload');
  let showingActivity = false,
    offsets = [0],
    stamp = '';
  async function activity(pages = [0]) {
    if (reload.disabled || tab.hidden) return;
    reload.disabled = graph.disabled = true;
    panel.setAttribute('aria-busy', 'true');
    panel.replaceChildren(ui('p', 'empty', 'Reading local activity…'));
    note('');
    try {
      const offset = pages.at(-1) ?? 0;
      const reply = await request<GoalDashboard>(
        'dashboard?offset=' + offset + (offset ? '&page=' + stamp : ''),
      );
      if (reply.offset !== offset || (offset && stamp !== reply.pageRevision)) throw new Error();
      offsets = pages;
      stamp = reply.pageRevision;
      render(
        panel,
        reply,
        () => void activity(offsets.slice(0, -1)),
        () => {
          if (reply.nextOffset !== null) void activity([...offsets, reply.nextOffset]);
        },
      );
      if (pages.length > 1 || document.activeElement === document.body)
        panel.focus({ preventScroll: true });
      panel.scrollTop = 0;
    } catch {
      offsets = [0];
      stamp = '';
      panel.replaceChildren(
        ui('h1', '', 'Activity unavailable'),
        ui(
          'p',
          'hint',
          pages.length > 1
            ? 'The report changed or expired. Refresh to start again.'
            : 'Check local project access and refresh.',
        ),
      );
    } finally {
      panel.removeAttribute('aria-busy');
      reload.disabled = graph.disabled = false;
    }
  }
  function navigate(tasks: boolean) {
    if (reload.disabled || (tasks && tab.hidden)) return;
    const returning = showingActivity && !tasks;
    showingActivity = tasks;
    note('');
    (tasks ? tab : graph).setAttribute('aria-current', 'page');
    (tasks ? graph : tab).removeAttribute('aria-current');
    document.title = (tasks ? 'Activity' : 'Architecture') + ' · Srijika Studio';
    by('explore').hidden = tasks || returning;
    panel.hidden = !tasks;
    if (tasks) {
      window.history.replaceState(null, '', location.pathname + '?tab=activity');
      void activity();
    } else {
      if (location.search === '?tab=activity')
        window.history.replaceState(null, '', location.pathname);
      panel.replaceChildren();
      tab.disabled = true;
      void refresh().finally(() => {
        by('explore').hidden = false;
        tab.disabled = false;
        wire();
      });
    }
  }
  tab.onclick = () => navigate(true);
  graph.onclick = () => navigate(false);
  reload.onclick = () => navigate(showingActivity);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (showingActivity) {
      note('Activity may be out of date. Refresh to check the latest evidence.');
      return;
    }
    if (!revision) return;
    stale = true;
    note('View may be out of date. Refresh before using source locations.');
    details();
  });
  window.addEventListener('resize', wire);
  navigate(!tab.hidden && location.search === '?tab=activity');
}
