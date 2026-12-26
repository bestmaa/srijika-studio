import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { digest } from './backend/impact.js';
import { sessionPage } from './backend/context-session.js';
import { validSelection } from './backend/selection.js';
import { disclosurePolicy } from './disclosure.js';
import { isModuleQuery, validModuleSelector } from './module-query-sources.js';
import {
  queryProject,
  querySources,
  type QueryData,
  type QueryProject,
} from './project-query-sources.js';

export interface ProjectQueryHost {
  queriesOnly?: boolean;
  queryDecisions?: boolean;
  queryUsage?: boolean;
  permissionRevision?: string;
  authorizeQuery?: <T>(
    operation: { root: string; capability: string },
    work: () => Promise<T>,
  ) => Promise<T>;
}

interface QueryTransport extends ProjectQueryHost {
  connection?: string;
  marker?: string;
}

const dedicated = [
  ['context.read', 'context', 'srijika_context'],
  ['task.read', 'task', 'srijika_task'],
  ['checks.project', 'check', 'srijika_project_checks'],
  ['backend.preview', 'backend generate --dry-run', 'srijika_preview'],
  ['workspace.graph', 'workspace graph', 'srijika_workspace_graph'],
  ['workspace.discover', 'workspace discover', 'srijika_workspace_discover'],
] as const;
const methods = {
  'summary.owners': 'summary check',
  'tests.plan': 'affected-tests',
  'checks.report': 'check --report',
  'decisions.list': 'memory list',
  'usage.totals': 'usage show',
  'modules.inventory': 'query',
  'modules.plan': 'query',
  'modules.evidence': 'query',
} as const;
const hash = Type.String({ pattern: '^[0-9a-f]{64}$' });
const schema = Type.Object(
  {
    id: Type.String(),
    selector: Type.Optional(Type.String({ minLength: 1, maxLength: 1024 })),
    profile: Type.Optional(
      Type.Union([Type.Literal('code'), Type.Literal('visual'), Type.Literal('all')]),
    ),
    offset: Type.Optional(Type.Integer({ minimum: 0, maximum: 100000 })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
    bytes: Type.Optional(Type.Integer({ minimum: 512, maximum: 8192 })),
    revision: Type.Optional(hash),
    session: Type.Optional(Type.String({ pattern: '^[A-Za-z0-9_-]{1,64}$' })),
    ack: Type.Optional(hash),
  },
  { additionalProperties: false },
);
export type ProjectQuery = Static<typeof schema>;
const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const fingerprint = (value: unknown) => digest(JSON.stringify(value));
const header = { version: 1, maxQueries: 6, maxBytes: 8192, maxLimit: 50 } as const;

function capabilities({ kind }: QueryProject, host: ProjectQueryHost) {
  const single = kind === 'api' || kind === 'browser' || kind === 'react' || kind === 'service';
  const modules = single || kind === 'mixed';
  return [
    ...(host.queriesOnly ? [] : dedicated).map(([id, cli, tool]) => ({
      id,
      cli,
      tool,
      batch: false,
      permission: 'read',
      enabled:
        id === 'workspace.graph'
          ? kind === 'mixed'
          : id === 'workspace.discover'
            ? !single || kind === 'service'
            : id === 'backend.preview'
              ? kind === 'api' || kind === 'service'
              : single,
    })),
    ...Object.entries(methods).map(([id, cli]) => {
      const permission =
        id === 'decisions.list' ? 'decisions' : id === 'usage.totals' ? 'usage' : 'read';
      const allowed =
        permission === 'decisions'
          ? host.queryDecisions === true
          : permission === 'usage'
            ? host.queryUsage === true
            : true;
      return {
        id,
        cli: id === 'checks.report' && kind === 'api' ? 'backend check --report' : cli,
        tool: 'srijika_query',
        batch: true,
        ...(id === 'tests.plan' || id === 'decisions.list' || id === 'modules.inventory'
          ? { selector: 'optional' }
          : id === 'modules.plan' || id === 'modules.evidence'
            ? { selector: 'required' }
            : {}),
        ...(id === 'checks.report' && kind === 'react'
          ? { profiles: ['code', 'visual', 'all'] }
          : {}),
        permission,
        enabled:
          allowed &&
          (isModuleQuery(id)
            ? modules
            : single && (id !== 'checks.report' || kind === 'react' || kind === 'api')),
      };
    }),
  ];
}

async function open(root: string, host: QueryTransport) {
  const inspect = async () => {
    const project = await queryProject(root).catch(() => undefined);
    if (!project || (host.marker && host.marker !== project.marker))
      return 'PROJECT_UNAVAILABLE' as const;
    return { ...project, catalog: capabilities(project, host) };
  };
  if (!host.authorizeQuery) return inspect();
  try {
    return await host.authorizeQuery({ root, capability: 'capabilities.read' }, inspect);
  } catch {
    return 'DENIED' as const;
  }
}

export async function projectCapabilities(root: string, host: QueryTransport = {}) {
  const project = await open(root, host);
  if (typeof project === 'string') return { version: 1, code: project } as const;
  return { ...header, kind: project.kind, capabilities: project.catalog };
}

type Code =
  | 'INVALID_QUERY'
  | 'DENIED'
  | 'UNSUPPORTED'
  | 'STALE'
  | 'BUDGET'
  | 'UNAVAILABLE'
  | 'PROJECT_UNAVAILABLE';
const failure = (index: number, code: Code, id: string | null = null) => ({
  index,
  id,
  ok: false as const,
  code,
});

async function pageFor(
  index: number,
  q: ProjectQuery,
  data: QueryData,
  root: string,
  host: QueryTransport,
  policy: string,
) {
  const { id, offset = 0, limit = 20, bytes = 4096, selector, profile, session, ack } = q;
  const scope = [
    policy,
    !!host.queryDecisions,
    !!host.queryUsage,
    host.permissionRevision,
    id,
    selector,
    profile,
  ];
  const revision = fingerprint([root, scope, data]);
  if (q.revision !== undefined && q.revision !== revision) return failure(index, 'STALE', id);
  if (offset > data.rows.length || (offset > 0 && !q.revision))
    return failure(index, 'INVALID_QUERY', id);
  const total = data.rows.length;
  const items: unknown[] = [];
  const result = () => ({
    version: 1,
    revision,
    total,
    offset,
    withheld: data.withheld,
    omitted: total - items.length,
    nextOffset: offset + items.length < total ? offset + items.length : null,
    details: data.details,
    items,
  });
  const wrap = <T>(page: T) => ({ index, id, ok: true as const, page });
  for (const row of data.rows.slice(offset, offset + limit)) {
    items.push(row);
    if (size(wrap(result())) > bytes) {
      items.pop();
      break;
    }
  }
  const page = result();
  if ((!items.length && offset < total) || size(wrap(page)) > bytes)
    return failure(index, 'BUDGET', id);
  if (!session || (host.authorizeQuery && !host.permissionRevision)) return wrap(page);
  return wrap(
    await sessionPage(
      root,
      {
        session,
        ack,
        cache: host.connection ? 'memory' : 'disk',
        scope: [host.connection ?? 'cli'],
      },
      ['queries', ...scope, offset, limit, bytes],
      page,
    ),
  );
}

/** Requests are independent. Only the project graph is shared within a batch. */
export async function projectQueries(start: string, requests: unknown, host: QueryTransport = {}) {
  if (
    !Array.isArray(requests) ||
    !requests.length ||
    requests.length > header.maxQueries ||
    size(requests) > 16384
  )
    return { version: 1, code: 'INVALID_BATCH' } as const;
  const project = await open(start, host);
  if (typeof project === 'string')
    return {
      version: 1,
      results: requests.map((_, index) => failure(index, project)),
    };
  const { fs, catalog, kind } = project;
  const root = fs.root;
  const source = querySources(project);
  async function one(request: unknown, index: number) {
    if (
      !request ||
      typeof request !== 'object' ||
      !('id' in request) ||
      typeof request.id !== 'string'
    )
      return failure(index, 'INVALID_QUERY');
    if (!Object.hasOwn(methods, request.id)) return failure(index, 'DENIED');
    const id = request.id;
    const method = catalog.find((row) => row.id === id);
    if (!method?.enabled)
      return failure(index, method?.permission === 'read' ? 'UNSUPPORTED' : 'DENIED', id);
    if (!Value.Check(schema, request)) return failure(index, 'INVALID_QUERY', id);
    const q = request;
    if (
      (q.ack && !q.session) ||
      (isModuleQuery(id)
        ? !validModuleSelector(id, q.selector) || !!q.session
        : q.selector &&
          (!['tests.plan', 'decisions.list'].includes(id) || !validSelection(q.selector))) ||
      (q.profile && (id !== 'checks.report' || kind !== 'react'))
    )
      return failure(index, 'INVALID_QUERY', id);
    const read = async () => {
      try {
        const policy = await disclosurePolicy(root);
        if (q.selector && !policy.allowsText(q.selector)) return failure(index, 'DENIED', id);
        const data = await source(q, policy);
        if ((await disclosurePolicy(root)).revision !== policy.revision)
          return failure(index, 'STALE', id);
        return await pageFor(index, q, data, root, host, policy.revision);
      } catch {
        return failure(index, 'UNAVAILABLE', id);
      }
    };
    if (!host.authorizeQuery) return read();
    try {
      return await host.authorizeQuery({ root, capability: id }, read);
    } catch {
      return failure(index, 'DENIED', id);
    }
  }
  const results = [];
  for (const [i, row] of requests.entries()) results.push(await one(row, i));
  return { version: 1, results };
}
