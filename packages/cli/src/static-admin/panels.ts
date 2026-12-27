export class PanelUnavailable extends Error {}

export function panelLoader<T>(load: () => Promise<T>) {
  let pending: Promise<T> | undefined;
  return () => {
    pending ??= load().catch(() => {
      pending = undefined;
      throw new PanelUnavailable();
    });
    return pending;
  };
}

export const loadTeam = panelLoader(() => import('./team.js'));
export const loadGraph = panelLoader(() => import('./graph.js'));

type Network = { saveData?: boolean; effectiveType?: string };

export function mayWarm(online: boolean, network?: Network) {
  return online && !network?.saveData && !['2g', 'slow-2g'].includes(network?.effectiveType ?? '');
}

export function warmPanel(anchor: HTMLAnchorElement, path: string) {
  const load = path === '/team-access' ? loadTeam : path === '/graph' ? loadGraph : undefined;
  if (!load) return;
  const destination = anchor.href;
  const warm = () => {
    const { connection } = navigator as Navigator & { connection?: Network };
    if (anchor.href !== destination || !mayWarm(navigator.onLine, connection)) return;
    void load().catch(() => undefined);
  };
  anchor.addEventListener('focus', warm);
  anchor.addEventListener('pointerenter', (event) => {
    if (event.pointerType !== 'touch') warm();
  });
}
