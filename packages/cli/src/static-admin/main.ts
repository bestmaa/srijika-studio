import {
  capabilities,
  current,
  request,
  HttpError,
  unavailable,
  type Access,
  type User,
} from './api.js';
import { identify, denied, monitor } from './auth.js';
import { mount, root, el, link, logo, button, setBrand } from './dom.js';
import { directory } from './directory.js';
import { loadTeam, loadGraph, PanelUnavailable } from './panels.js';
import { records } from './records.js';
import { pagePath, transitions } from './navigation.js';
import { createShell } from './shell.js';

async function screen(
  url: URL,
  access: Access,
  user: User,
  replace: (path: string) => void,
  active: () => boolean,
) {
  const path = pagePath(url);
  if (!path) return directory(access);
  if (path === '/team-access' && access.canManage) {
    const { team } = await loadTeam();
    if (active()) return team(user, url.searchParams);
    return;
  }
  if (path === '/graph' && access.canExplore) {
    const { graph } = await loadGraph();
    if (active()) return graph(url.searchParams);
    return;
  }
  const [, section, name, record, ...other] = path.split('/');
  if (section === 'resources' && name && !other.length && Object.hasOwn(access.resources, name)) {
    return records(name, access.resources[name]!, url.searchParams, replace, record);
  }
  throw unavailable();
}
function display(access: Access, user: User) {
  const { shell, pending, show } = createShell(access, user);
  monitor(user.id);
  let sequence = 0;
  const replace = transitions(shell, (url) => void render(url));
  async function render(url: URL, first = false) {
    const ticket = ++sequence;
    const active = () => ticket === sequence && shell.isConnected;
    pending(url);
    let checking = !first;
    try {
      if (!first) {
        const [next, allowed] = await Promise.all([current(), capabilities()]);
        if (!active()) return;
        if (
          next?.id !== user.id ||
          next.owner !== user.owner ||
          next.username !== user.username ||
          access.canManage !== allowed.canManage ||
          access.canExplore !== allowed.canExplore ||
          Object.keys(access.resources).sort().join() !==
            Object.keys(allowed.resources).sort().join()
        ) {
          root.replaceChildren();
          location.reload();
          return;
        }
        access = allowed;
        checking = false;
      }
      const page = await screen(url, access, user, replace, active);
      if (page && active()) show(page, !first);
    } catch (error) {
      if (!active()) return;
      if (error instanceof HttpError && [401, 403, 404].includes(error.status)) {
        if (checking) {
          root.replaceChildren();
          location.reload();
          return;
        }
        const identity = await current().catch(() => null);
        if (!active()) return;
        if (identity?.id !== user.id) {
          root.replaceChildren();
          location.reload();
          return;
        }
        const message = error.status === 404 ? 'Record unavailable' : 'Access denied';
        show(
          el('section', 'stack', el('h1', '', message), link('Back to resources', '', 'secondary')),
          !first,
        );
        return;
      }
      show(
        el(
          'section',
          'stack',
          el('h1', '', 'Workspace unavailable'),
          el('p', 'muted', 'Check the connection and try again.'),
          error instanceof PanelUnavailable
            ? button('Reload panel', () => location.reload())
            : button('Try again', () => void render(url)),
        ),
        !first,
      );
    }
  }
  void render(new URL(location.href), true);
}

async function start() {
  const config = await request<{ brand: string; mount: string }>(mount + '/admin.json');
  if (config.mount !== mount) throw new Error('Check admin configuration.');
  setBrand(config.brand);
  const user = await identify();
  if (!user) return;
  display(await capabilities(), user);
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

// Optional panels import these bindings from the running application.
export * from './api.js';
export * from './dom.js';
export * from './icons.js';
