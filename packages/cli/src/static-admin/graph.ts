import { request } from './api.js';
import { el, heading, link, title } from './dom.js';
import { type Graph, type Point, type Direction, trace, visibleGraph } from './graph-paths.js';
import { destination, searchable, url } from './graph-results.js';

function directions(selected: Point, direction: Direction) {
  const tabs = el('nav', 'tabs');
  tabs.setAttribute('aria-label', 'Impact direction');
  for (const key of ['downstream', 'upstream'] as const) {
    const label = key === 'upstream' ? 'Dependencies' : 'Affected consumers';
    const tab = link(label, url(selected, key));
    if (key === direction) tab.setAttribute('aria-current', 'page');
    tabs.append(tab);
  }
  return tabs;
}

export async function graph(params: URLSearchParams) {
  const view = visibleGraph(await request<Graph>('/api/_admin/graph'));
  const nodes = [...view.index.values()];
  const selected = params.has('node') ? view.index.get(params.get('node')!) : nodes[0];
  const direction = params.get('direction') === 'upstream' ? 'upstream' : 'downstream';
  const list = el('nav', 'node-list');
  list.setAttribute('aria-label', 'Matching nodes');
  const sidebar = searchable(
    selected ? [selected, ...nodes.filter((node) => node !== selected)] : nodes,
    'Search nodes',
    list,
    (node) => node,
    (node) => {
      const a = link(node.label, url(node, direction));
      a.append(el('small', '', title(node.kind)));
      if (node === selected) a.setAttribute('aria-current', 'page');
      return el('div', '', a);
    },
  );
  const panel = el('section', 'stack pad impact');
  if (selected) {
    const name = el('h2', '', selected.label);
    name.tabIndex = -1;
    name.autofocus = params.has('node');
    panel.append(
      el('div', 'row', name, el('span', 'badge', title(selected.kind))),
      el('code', 'muted', selected.id),
      directions(selected, direction),
      el(
        'p',
        'muted',
        direction === 'upstream'
          ? 'What this node depends on, starting with its direct dependencies.'
          : 'What could change if you edit this node, starting with its direct consumers.',
      ),
    );
    const hits = trace(view, selected.id, direction);
    const results = el('ul', 'destinations');
    results.setAttribute('aria-label', 'Reachable nodes');
    panel.append(
      hits.length
        ? searchable(
            hits,
            'Filter paths',
            results,
            (hit) => hit.node,
            (hit) => destination(hit, direction),
          )
        : el('p', 'empty', 'No connections in this direction.'),
    );
  } else {
    panel.append(
      el(
        'p',
        'empty',
        nodes.length ? 'Node unavailable. Choose a node from the list.' : 'No nodes available.',
      ),
    );
  }
  return el(
    'section',
    'stack',
    heading('Connections', nodes.length + ' nodes · ' + view.edges.length + ' connections'),
    el('div', 'panel explorer', el('aside', 'pad', sidebar), panel),
  );
}
