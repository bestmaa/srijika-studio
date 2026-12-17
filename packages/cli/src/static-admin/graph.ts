import { request } from './api.js';
import { el, heading, link, params, search, title } from './dom.js';
import { icon } from './icons.js';

interface Point {
  id: string;
  label: string;
  kind: string;
  app?: string;
}
interface Edge {
  from: string;
  to: string;
  reason: string;
}
interface Graph {
  nodes: Point[];
  edges: Edge[];
}
export async function graph() {
  const { nodes, edges } = await request<Graph>('/api/_admin/graph');
  const index = new Map(nodes.map((n) => [n.id, n]));
  const selected = index.get(params.get('node') ?? '') ?? nodes[0];
  const list = el('nav', 'node-list');
  list.setAttribute('aria-label', 'Matching nodes');
  const url = (n: Point) => '/graph?node=' + encodeURIComponent(n.id);
  function update(query: string) {
    list.replaceChildren();
    for (const n of nodes) {
      if (!(n.id + ' ' + n.label).toLowerCase().includes(query)) continue;
      const a = link(n.label || n.id, url(n));
      if (n === selected) a.setAttribute('aria-current', 'page');
      list.append(a);
    }
    if (!list.childElementCount) list.append(el('p', 'muted', 'No matching nodes.'));
  }
  update('');
  const panel = el('section', 'stack pad');
  if (selected) {
    panel.append(
      el('span', 'badge', title(selected.kind)),
      el('h2', '', selected.label),
      el('code', 'muted', selected.id),
    );
    for (const incoming of [true, false]) {
      panel.append(el('h3', '', incoming ? 'Depends on' : 'Used by'));
      const related = edges.filter((e) => (incoming ? e.from : e.to) === selected.id);
      if (!related.length) panel.append(el('p', 'muted', 'No connections.'));
      for (const edge of related) {
        const next = index.get(incoming ? edge.to : edge.from);
        if (!next) continue;
        const point = link('', url(next), 'edge');
        point.append(
          el('div', 'identity', el('strong', '', next.label), el('small', 'muted', edge.reason)),
          icon('arrow'),
        );
        panel.append(point);
      }
    }
  }
  return el(
    'section',
    'stack',
    heading('Connections', nodes.length + ' nodes · ' + edges.length + ' connections'),
    el(
      'div',
      'panel explorer',
      el('aside', 'stack pad', search('Search nodes', update), list),
      panel,
    ),
  );
}
