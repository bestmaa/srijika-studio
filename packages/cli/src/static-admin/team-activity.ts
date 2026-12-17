import { service, type User } from './api.js';
import { button, el, search } from './dom.js';

interface EventRecord {
  actor: string;
  event: string;
  subject: string;
  created: string;
  correlation: string;
}

export async function activity() {
  const [accounts, events] = await Promise.all([
    service<User[]>('auth/list'),
    service<EventRecord[]>('audit/list'),
  ]);
  const names = new Map(accounts.map((a) => [a.id, a.username]));
  const rows = events.map((e) => {
    const who = names.get(e.actor) ?? e.actor;
    const subject = names.get(e.subject) ?? e.subject;
    const index = [e.event, who, e.actor, subject, e.subject, e.correlation, e.created]
      .join(' ')
      .toLowerCase();
    return {
      index,
      node: el(
        'article',
        'card stack',
        el('strong', '', e.event),
        el('span', '', who + ' → ' + subject),
        el('small', 'muted', e.created + ' · ' + e.correlation),
      ),
    };
  });
  let matches = rows;
  const list = el('div', 'stack');
  const more = button('Show more', () => show(list.childElementCount + 25));
  function show(count: number) {
    list.replaceChildren(...matches.slice(0, count).map((row) => row.node));
    if (!matches.length) list.append(el('p', 'muted', 'No matching events.'));
    more.hidden = count >= matches.length;
  }
  const filter = search('Search security history', (query) => {
    matches = rows.filter((r) => r.index.includes(query));
    show(25);
  });
  show(25);
  return el('section', 'panel stack', el('h2', '', 'Security history'), filter, list, more);
}
