import { service, unavailable, type User } from './api.js';
import { el, heading, link } from './dom.js';
import type { Directory, Save, Selection } from './team-controls.js';
import { members } from './team-members.js';
import { roles, departments } from './team-roles.js';
import { activity } from './team-activity.js';

const path = '/team-access';
const tabs = {
  members: 'Members',
  roles: 'Roles & API access',
  departments: 'Departments',
  activity: 'Security history',
};

function navigation(active: string) {
  const nav = el('nav', 'tabs');
  nav.setAttribute('aria-label', 'Team access');
  for (const [key, label] of Object.entries(tabs)) {
    const tab = link(label, path + '?tab=' + key);
    if (key === active) tab.setAttribute('aria-current', 'page');
    nav.append(tab);
  }
  return nav;
}

async function contents(tab: string, user: User, save: Save, selected?: Selection) {
  if (tab === 'activity') return activity();
  if (tab === 'roles') return roles(await service<Directory>('roles/list'), save, selected?.role);
  const [accounts, data] = await Promise.all([
    service<User[]>('auth/list'),
    service<Directory>('roles/list'),
  ]);
  if (tab === 'departments') return departments(accounts, data, save);
  return members(accounts, data, user, save, selected);
}

export async function team(user: User, params: URLSearchParams): Promise<HTMLElement> {
  if (!user.owner) throw unavailable();
  const requested = params.get('tab') ?? '';
  const tab = Object.hasOwn(tabs, requested) ? requested : 'members';
  const content = el('div', 'stack');
  const save: Save = async (action, body, message, selected) => {
    if (content.inert || !content.isConnected) return;
    content.inert = true;
    try {
      await service(action, body);
      if (!content.isConnected) return;
      if (action === 'auth/reset' && selected?.username === user.username) {
        location.reload();
        return;
      }
      const status = el('p', 'notice', message);
      status.setAttribute('role', 'status');
      content.replaceChildren(status);
      try {
        content.append(await contents(tab, user, save, selected));
      } catch {
        content.append(link('Reload team access', path + '?tab=' + tab, 'secondary'));
      }
    } finally {
      content.inert = false;
    }
  };
  content.append(await contents(tab, user, save));
  return el(
    'section',
    'stack',
    heading('Team access', 'Manage accounts, roles and access to your workspace.'),
    navigation(tab),
    content,
  );
}
