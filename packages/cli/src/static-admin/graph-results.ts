import { button, el, link, search, title } from './dom.js';
import { type Direction, type Point, type Trace, steps } from './graph-paths.js';
import { icon } from './icons.js';

export function url(node: Point, direction: Direction) {
  return '/graph?' + new URLSearchParams({ node: node.id, direction }).toString();
}

export function searchable<T>(
  items: T[],
  label: string,
  list: HTMLElement,
  point: (item: T) => Point,
  render: (item: T) => HTMLElement,
) {
  let matches = items;
  const status = el('small', 'muted');
  status.setAttribute('role', 'status');
  const more = button('Show more', () => append(true));
  more.setAttribute('aria-label', label === 'Search nodes' ? 'Show more nodes' : 'Show more paths');
  function append(focus: boolean) {
    const start = list.childElementCount;
    for (const item of matches.slice(start, start + 25)) list.append(render(item));
    more.hidden = list.childElementCount >= matches.length;
    const total = matches.length === 1 ? '1 result' : matches.length + ' results';
    status.textContent = matches.length
      ? (more.hidden ? '' : list.childElementCount + ' of ') + total
      : 'No matches.';
    if (focus) list.children[start]?.querySelector<HTMLElement>('a')?.focus();
  }
  const input = search(label, (query) => {
    matches = !query
      ? items
      : items.filter((item) => {
          const { label, id, kind, app } = point(item);
          return [label, id, kind, app].join(' ').toLowerCase().includes(query);
        });
    list.replaceChildren();
    append(false);
  });
  input.onkeydown = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'Enter') {
      event.preventDefault();
      list.querySelector('a')?.focus();
    }
  };
  append(false);
  return el('div', 'stack graph-results', el('div', 'row', input, status), list, more);
}

export function destination(hit: Trace, direction: Direction) {
  const { node, reasons, previous } = hit;
  const summary = hit.steps === 1 ? reasons.join(' · ') : 'Via ' + previous!.node.label;
  const jump = link('', url(node, direction), 'edge');
  jump.append(
    el('span', 'identity', el('strong', '', node.label), el('small', '', summary)),
    el('span', 'badge', title(node.kind)),
    icon('arrow'),
  );
  const row = el('li', '', jump);
  if (hit.steps > 1) {
    const toggle = el('summary', '', 'View path · ' + hit.steps + ' steps');
    toggle.setAttribute('aria-label', 'View path to ' + node.label + ' in ' + hit.steps + ' steps');
    const detail = el('details', 'trace', toggle);
    detail.ontoggle = () => {
      if (!detail.open || detail.childElementCount > 1) return;
      const trail = el('ol');
      trail.setAttribute('aria-label', 'Path to ' + node.label);
      for (const step of steps(hit)) {
        const label = step.node.label;
        const name = step.previous
          ? link(label, url(step.node, direction))
          : el('strong', '', label);
        const reason = step.previous ? step.reasons.join(' · ') : 'Selected node';
        const kind = el('span', 'badge', title(step.node.kind));
        trail.append(el('li', '', el('div', 'row', name, kind), el('small', '', reason)));
      }
      detail.append(trail);
    };
    row.append(detail);
  }
  return row;
}
