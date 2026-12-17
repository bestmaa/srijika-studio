import type { User } from './api.js';
import { button, el, search } from './dom.js';
import type { Directory, Save, Selection } from './team-controls.js';
import { addAccount, assignments, security } from './team-account.js';

function summaries(data: Directory) {
  const roles = new Map(data.roles.map((r) => [r.id, r.name]));
  const teams = new Map(data.departments.map((d) => [d.id, d.name]));
  const result = new Map<string, string[]>();
  for (const m of data.memberships) {
    const entries = result.get(m.account) ?? [];
    entries.push(roles.get(m.role) + ' · ' + teams.get(m.department));
    result.set(m.account, entries);
  }
  return result;
}

function memberButton(account: User, description: string[], choose: () => void) {
  const { username, active, owner } = account;
  const item = button('', choose, 'member');
  item.setAttribute('aria-label', 'Manage ' + username);
  const row = el(
    'span',
    'row',
    el('strong', '', username),
    el('span', 'badge', active ? 'Active' : 'Suspended'),
  );
  if (owner) row.append(el('span', 'badge', 'Owner'));
  item.append(
    row,
    el('small', 'muted', description.join(', ') || (owner ? 'Full access' : 'No roles yet')),
  );
  return item;
}

function editor(account: User, data: Directory, me: User, save: Save, department?: string) {
  return el(
    'section',
    'panel stack',
    el('h2', '', 'Manage ' + account.username),
    account.owner &&
      el('p', 'muted', 'Owners have full access. Roles apply when ownership is removed.'),
    assignments(account, data, save, department),
    security(account, me, save),
  );
}

export function members(
  accounts: User[],
  data: Directory,
  me: User,
  save: Save,
  selected?: Selection,
) {
  const descriptions = summaries(data);
  const panel = el('div');
  const list = el('div', 'stack');
  const empty = el('p', 'muted', 'No matching members.');
  const items = accounts.map((account) => {
    const node = memberButton(account, descriptions.get(account.id) ?? [], () => select(account));
    return { node, account };
  });
  function select(account: User) {
    for (const item of items)
      item.node.setAttribute('aria-pressed', String(item.account.id === account.id));
    panel.replaceChildren(
      editor(
        account,
        data,
        me,
        save,
        account.username === selected?.username ? selected.department : undefined,
      ),
    );
  }
  const find = search('Search members or roles', (q) => {
    for (const { node } of items) node.hidden = !node.textContent?.toLowerCase().includes(q);
    empty.hidden = items.some((item) => !item.node.hidden);
  });
  empty.hidden = items.length > 0;
  list.append(...items.map((item) => item.node), empty);
  const initial = accounts.find((a) => a.username === selected?.username) ?? accounts[0];
  if (initial) {
    select(initial);
    const item = items.find((i) => i.account === initial);
    if (item) list.prepend(item.node);
  }
  const directory = el(
    'section',
    'panel stack',
    el('h2', '', 'Members ', el('span', 'badge', String(accounts.length))),
    find,
    list,
  );
  return el('div', 'stack', addAccount(save), el('div', 'team-grid', directory, panel));
}
