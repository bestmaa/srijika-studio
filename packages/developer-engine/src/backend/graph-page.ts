export const graphPage = String.raw`import type { GraphEdge, Query } from '../../lib/contracts';
import Workspace from '../../components/Workspace';
import Link from 'next/link';
import { session } from '../../lib/session';
export const dynamic = 'force-dynamic';
export default async function Connections({ searchParams }: { searchParams: Promise<Query> }) {
  const { graph, capabilities, canManage } = await session();
  const data = await graph(),
    params = await searchParams;
  const q = Object.fromEntries(Object.entries(params).filter((p): p is [string, string] => typeof p[1] === 'string'));
  const byId = new Map(data.nodes.map((n) => [n.id, n]));
  const current = byId.get(q.node ?? '');
  const upstream = q.direction === 'upstream';
  const search =
    typeof q.search === 'string' ? q.search.slice(0, 128).toLowerCase() : '';
  const ids = data.nodes.filter((n) =>
    (n.label + ' ' + n.id).toLowerCase().includes(search),
  );
  const apps = [...new Set(data.nodes.map((n) => n.app).filter(Boolean))];
  const adjacent = new Map<string, GraphEdge[]>();
  for (const e of data.edges) {
    const from = upstream ? e.from : e.to;
    if (!adjacent.has(from)) adjacent.set(from, []);
    adjacent.get(from)?.push(e);
  }
  const queue = current ? [current.id] : [],
    seen = new Set(queue),
    parent = new Map<string, { id: string; reason: string }>();
  for (const id of queue) {
    for (const e of adjacent.get(id) ?? []) {
      const next = upstream ? e.to : e.from;
      if (!seen.has(next)) {
        seen.add(next);
        parent.set(next, { id, reason: e.reason });
        queue.push(next);
      }
    }
  }
  const hits = queue
    .slice(1)
    .filter((id) => !q.app || byId.get(id)?.app === q.app);
  const page = Math.max(
    0,
    Math.min(
      Math.floor((hits.length - 1) / 25),
      Number.parseInt(q.page ?? '', 10) || 0,
    ),
  );
  const url = (id: string, p = 0) =>
    '/graph-view?' +
    new URLSearchParams({
      node: id,
      direction: upstream ? 'upstream' : 'downstream',
      search,
      app: q.app ?? '',
      page: String(p),
    });
  function path(id: string) {
    const steps = [];
    while (parent.has(id)) {
      const step = parent.get(id);
      if (!step) break;
      steps.push(step.reason + ' · ' + (byId.get(id)?.label ?? id));
      id = step.id;
    }
    return steps.reverse().join(' → ');
  }
  return (
    <Workspace
      names={Object.keys((await capabilities()) ?? {}).sort()}
      management={canManage()}
      connections
      graph
    >
      <h1>Connections</h1>
      <section className="connections">
        <form className="filters" method="get">
          <label>
            Search connections
            <input name="search" defaultValue={search} />
          </label>
          <label>
            Direction
            <select
              name="direction"
              defaultValue={upstream ? 'upstream' : 'downstream'}
            >
              <option value="downstream">Affected consumers</option>
              <option value="upstream">Dependencies</option>
            </select>
          </label>
          <label>
            Destination app
            <select name="app" defaultValue={q.app ?? ''}>
              <option value="">All apps</option>
              {apps.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </label>
          {current && <input type="hidden" name="node" value={current.id} />}
          <button>Explore</button>
        </form>
        {ids.length > 50 && <p>Showing the first 50 of {ids.length} matches. Narrow your search to see more.</p>}
        {!ids.length && <p>No matching connections.</p>}
        <nav className="nodes" aria-label="Matching nodes">
          {ids.slice(0, 50).map((n) => (
            <Link key={n.id} href={url(n.id)}>
              {n.label} ({n.kind})
            </Link>
          ))}
        </nav>
        {current && (
          <section>
            <h2>{current.label}</h2>
            <p>{hits.length} reachable nodes</p>
            {!!hits.length && (
              <figure>
                <svg
                  role="img"
                  aria-label="Paths from selected node to first results"
                  viewBox={'0 0 500 ' + (Math.min(5, hits.length) * 32 + 12)}
                  style={{ width: '100%', maxWidth: 600 }}
                >
                  {hits.slice(page * 25, page * 25 + 5).map((id, i) => (
                    <g key={id}>
                      <path
                        d={'M 12 10 V ' + (i * 32 + 18) + ' H 52'}
                        fill="none"
                        stroke="currentColor"
                      />
                      <circle cx="52" cy={i * 32 + 18} r="3" />
                      <text x="64" y={i * 32 + 23} fontSize="13">
                        {(byId.get(id)?.label ?? id)}
                      </text>
                    </g>
                  ))}
                </svg>
                <figcaption>Reachable from {current.label}</figcaption>
              </figure>
            )}
            <ol start={page * 25 + 1}>
              {hits.slice(page * 25, page * 25 + 25).map((id) => (
                <li key={id}>
                  <Link href={url(id)}>{(byId.get(id)?.label ?? id)}</Link>
                  <p>{path(id)}</p>
                </li>
              ))}
            </ol>
            {page > 0 && <Link href={url(current.id, page - 1)}>Previous</Link>}{' '}
            {(page + 1) * 25 < hits.length && (
              <Link href={url(current.id, page + 1)}>Next</Link>
            )}
          </section>
        )}
      </section>
    </Workspace>
  );
}
`;
