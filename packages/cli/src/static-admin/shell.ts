import type { Access, User } from './api.js';
import { leave } from './auth.js';
import { root, el, brand, link, logo, button, title } from './dom.js';
import { pagePath } from './navigation.js';
import { warmPanel } from './panels.js';
import { icon } from './icons.js';

function navigation(access: Access, user: User) {
  const nav = el('nav', 'menu');
  nav.id = 'menu';
  nav.setAttribute('aria-label', 'Main navigation');
  function item(name: string, url: string, symbol: Parameters<typeof icon>[0]) {
    const a = link(name, url);
    a.prepend(icon(symbol));
    warmPanel(a, url);
    nav.append(a);
  }
  item('Overview', '', 'grid');
  if (access.canManage) item('Team access', '/team-access', 'people');
  if (access.canExplore) item('Connections', '/graph', 'graph');
  const keys = Object.keys(access.resources).sort();
  if (keys.length) nav.append(el('small', 'label', 'Resources'));
  for (const name of keys) item(title(name), '/resources/' + name, 'table');
  const avatar = el('span', 'avatar', user.username.slice(0, 1).toUpperCase());
  const profile = el(
    'div',
    'profile',
    avatar,
    el(
      'div',
      'identity',
      el('strong', '', user.username),
      el('small', 'muted', user.owner ? 'Owner' : 'Member'),
    ),
  );
  return el('aside', 'sidebar', logo(), nav, profile, leave());
}
export function createShell(access: Access, user: User) {
  const toggle = button(
    'Menu',
    () => {
      const open = root.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
    },
    'menu-button',
  );
  toggle.prepend(icon('menu'));
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'menu');
  const label = el('strong');
  const bar = el('div', 'topbar', toggle, link('Workspace', ''), el('span', 'sep', '/'), label);
  const content = el('div', 'content');
  const main = el('main', 'workspace', bar, content);
  const sidebar = navigation(access, user);
  const shell = el('div', 'layout', sidebar, main);
  root.replaceChildren(shell);
  function pending(url: URL) {
    root.classList.remove('open');
    toggle.setAttribute('aria-expanded', 'false');
    const path = pagePath(url);
    for (const anchor of sidebar.querySelectorAll('a')) {
      const section = pagePath(new URL(anchor.href));
      if (path === section || (section && path.startsWith(section + '/')))
        anchor.setAttribute('aria-current', 'page');
      else anchor.removeAttribute('aria-current');
    }
    label.textContent = 'Opening…';
    const progress = el('p', 'muted', 'Loading workspace…');
    progress.setAttribute('role', 'status');
    content.setAttribute('aria-busy', 'true');
    content.replaceChildren(progress);
  }
  function show(page: HTMLElement, focus: boolean) {
    const heading = page.querySelector('h1');
    const name = heading?.textContent ?? 'Overview';
    label.textContent = name;
    document.title = name + ' · ' + brand;
    content.replaceChildren(page);
    content.removeAttribute('aria-busy');
    if (focus && heading) {
      heading.tabIndex = -1;
      window.scrollTo(0, 0);
      (page.querySelector<HTMLElement>('[autofocus]') ?? heading).focus();
    }
  }
  return { shell, pending, show };
}
