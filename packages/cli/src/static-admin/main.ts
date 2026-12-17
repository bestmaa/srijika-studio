import {
  capabilities,
  current,
  request,
  HttpError,
  unavailable,
  type Access,
  type User,
} from './api.js';
import { identify, denied, leave, monitor } from './auth.js';
import { mount, root, el, path, link, logo, button, title, setBrand } from './dom.js';
import { directory } from './directory.js';
import { graph } from './graph.js';
import { records } from './records.js';
import { team } from './team.js';
import { icon } from './icons.js';

async function screen(access: Access, user: User) {
  if (!path) return directory(access);
  if (path === '/team-access' && access.canManage) return team(user);
  if (path === '/graph' && access.canExplore) return graph();
  const [, section, name, record, ...other] = path.split('/');
  if (section === 'resources' && name && !other.length && Object.hasOwn(access.resources, name)) {
    return records(name, access.resources[name]!, record);
  }
  throw unavailable();
}
function navigation(access: Access, user: User) {
  const nav = el('nav', 'menu');
  nav.id = 'menu';
  nav.setAttribute('aria-label', 'Main navigation');
  function item(name: string, url: string, symbol: Parameters<typeof icon>[0]) {
    const a = link(name, url);
    a.prepend(icon(symbol));
    if (path === url || (url && path.startsWith(url + '/'))) a.setAttribute('aria-current', 'page');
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
function display(access: Access, user: User, page: HTMLElement) {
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
  const bar = el(
    'div',
    'topbar',
    toggle,
    link('Workspace', ''),
    el('span', 'sep', '/'),
    el('strong', '', page.querySelector('h1')?.textContent ?? 'Overview'),
  );
  const main = el('main', 'workspace', bar, el('div', 'content', page));
  root.replaceChildren(el('div', 'layout', navigation(access, user), main));
  monitor(user.id);
}

async function start() {
  const config = await request<{ brand: string; mount: string }>(mount + '/admin.json');
  if (config.mount !== mount) throw new Error('Check admin configuration.');
  setBrand(config.brand);
  const user = await identify();
  if (!user) return;
  const access = await capabilities();
  try {
    display(access, user, await screen(access, user));
  } catch (e) {
    if (!(e instanceof HttpError) || ![403, 404].includes(e.status)) throw e;
    if (!(await current())) {
      location.reload();
      return;
    }
    const message = e.status === 403 ? 'Access denied' : 'Record unavailable';
    display(
      access,
      user,
      el('section', 'stack', el('h1', '', message), link('Back to resources', '', 'secondary')),
    );
  }
}
void start().catch((e: unknown) => {
  if (e instanceof HttpError && e.status === 403) {
    denied();
    return;
  }
  root.replaceChildren(
    el(
      'main',
      'center',
      el(
        'div',
        'auth stack',
        logo(),
        el('h1', '', 'Workspace unavailable'),
        el('p', 'muted', 'Check the admin settings and API connection.'),
        button('Try again', () => location.reload()),
      ),
    ),
  );
});
