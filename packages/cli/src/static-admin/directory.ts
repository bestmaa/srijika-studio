import { el, heading, link, search, title } from './dom.js';
import { icon } from './icons.js';
import type { Access } from './api.js';

export function directory(access: Access) {
  const names = Object.keys(access.resources).sort();
  const items = el('div', 'entries');
  const count = el('span', 'counter');
  count.setAttribute('aria-live', 'polite');
  function filter(query: string) {
    const visible = names.filter((key) => (title(key) + ' ' + key).toLowerCase().includes(query));
    count.textContent = String(visible.length);
    items.replaceChildren();
    for (const name of visible) {
      const operations = Object.keys(access.resources[name]!.operations);
      const row = link('', '/resources/' + name, 'entry');
      row.setAttribute('aria-label', title(name));
      const description = el(
        'div',
        'identity',
        el('strong', '', title(name)),
        el('code', '', '/api/' + name),
      );
      const badges = el(
        'span',
        'badges',
        ...operations.map((op) => el('span', 'badge ' + op, title(op))),
      );
      row.append(el('span', 'tile', icon('table')), description, badges, icon('arrow'));
      items.append(row);
    }
    if (!visible.length)
      items.append(
        el(
          'p',
          'empty',
          names.length ? 'No matching resources.' : 'No resources are available to this account.',
        ),
      );
  }
  filter('');
  return el(
    'section',
    'stack',
    heading('Resources', 'Browse the collections you can access and manage their records.'),
    el(
      'div',
      'panel',
      el(
        'div',
        'toolbar',
        el('div', 'row', el('strong', '', 'All resources'), count),
        el('label', 'searchbox', icon('search'), search('Search resources', filter)),
      ),
      items,
    ),
  );
}
