import { mount } from './dom.js';

export function pagePath(url: URL) {
  return url.pathname.slice(mount.length).replace(/\/$/u, '');
}

function destination(event: MouseEvent) {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey ||
    !(event.target instanceof Element)
  )
    return;
  const anchor = event.target.closest<HTMLAnchorElement>('a[data-workspace]');
  if (
    !anchor ||
    anchor.target ||
    anchor.hasAttribute('download') ||
    anchor.relList.contains('external')
  )
    return;
  const url = new URL(anchor.href);
  if (url.origin !== location.origin || url.username || url.password || url.hash) return;
  if (url.pathname !== mount && !url.pathname.startsWith(mount + '/')) return;
  if (/^(?:\/(?:graph|team-access|resources\/[\w-]+(?:\/[\w-]+)?))?$/u.test(pagePath(url)))
    return url;
}

export function transitions(shell: HTMLElement, show: (url: URL) => void) {
  function navigate(url: URL, replace: boolean) {
    if (!shell.isConnected) return;
    if (replace) history.replaceState(null, '', url);
    else history.pushState(null, '', url);
    show(url);
  }
  shell.addEventListener('click', (event) => {
    const url = destination(event);
    if (!url) return;
    event.preventDefault();
    navigate(url, false);
  });
  window.addEventListener('popstate', () => {
    if (shell.isConnected) show(new URL(location.href));
    else location.reload();
  });
  return (path: string) => navigate(new URL(mount + path, location.origin), true);
}
