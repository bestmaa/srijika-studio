import { checkSrijikaArchitecture } from './architecture.js';
import { checkSrijikaUiDiagnostics } from './ui-diagnostics.js';
import { backendCheckReport } from './check-report.js';
import { reactCheckReport } from './react-check-report.js';
import { loadProjectImpact, ownerOf, taskMatches } from './backend/context.js';
import { planAffectedTests } from './backend/affected-tests.js';
import { discloseGraph, type DisclosurePolicy } from './disclosure.js';
import { readDecisions } from './local/project-memory.js';
import { readUsage } from './local/usage-store.js';
import { usageSummary } from './local/usage-summary.js';
import { SrijikaProjectFileSystem } from './project-filesystem.js';
import { workspaceMarkerKind } from './workspace-markers.js';
import { backendRootConflict, discoverWorkspaceApps } from './workspace-discovery.js';
import type { ProjectQuery } from './project-queries.js';
import { isModuleQuery, moduleQuerySource } from './module-query-sources.js';

export async function queryProject(start: string) {
  const fs = await SrijikaProjectFileSystem.open(start);
  const marker = await workspaceMarkerKind(fs);
  if (!marker || (marker === 'api' && (await backendRootConflict(fs.root)))) throw new Error();
  const kind = marker === 'workspace' ? (await discoverWorkspaceApps(fs.root)).source : marker;
  return { fs, kind, marker };
}

export type QueryProject = Awaited<ReturnType<typeof queryProject>>;
export type QueryData = {
  rows: readonly unknown[];
  withheld: number;
  details?: unknown;
  revision?: string;
};

async function loadGraph(root: string) {
  const snapshot = await loadProjectImpact(root, undefined, { cache: 'off' });
  if (snapshot.root !== root) throw new Error();
  return snapshot.graph;
}

export function querySources(project: QueryProject) {
  const { fs, kind } = project;
  let shared: ReturnType<typeof loadGraph> | undefined;
  const root = fs.root;
  return async (q: ProjectQuery, policy: DisclosurePolicy): Promise<QueryData> => {
    if (isModuleQuery(q.id)) return moduleQuerySource(project, q, policy);
    if (q.id === 'usage.totals') {
      const { byTask } = usageSummary(await readUsage(root), {
        input: null,
        cached: null,
        output: null,
      });
      const rows = byTask.filter((row) => policy.allowsText(row.task));
      return { rows, withheld: byTask.length - rows.length };
    }
    if (q.id === 'checks.report') {
      const options = { history: 'off' as const };
      if (kind === 'react' && !(await fs.isRegularFile('package.json'))) throw new Error();
      const result =
        kind === 'api'
          ? await backendCheckReport(root, options)
          : await reactCheckReport(
              root,
              q.profile === 'visual' ? null : await checkSrijikaArchitecture(root),
              q.profile === 'code' ? null : await checkSrijikaUiDiagnostics(root),
              options,
            );
      const { observations, withheld, profile, checked, status, counts, omitted } = result;
      return {
        rows: observations,
        withheld,
        details: { profile, checked, status, counts, omitted },
      };
    }
    shared ??= loadGraph(root);
    const { graph, withheld } = discloseGraph(await shared, policy);
    const revision = graph.revision;
    if (q.id === 'summary.owners') {
      const owners = new Map<string, number>();
      for (const row of graph.nodes) {
        const owner = ownerOf(row);
        owners.set(owner, (owners.get(owner) ?? 0) + 1);
      }
      const rows = [...owners.keys()].sort().map((owner) => ({ owner, nodes: owners.get(owner) }));
      return {
        rows,
        withheld,
        revision,
        details: { nodes: graph.nodes.length, edges: graph.edges.length },
      };
    }
    if (q.id === 'tests.plan') {
      const plan = planAffectedTests(graph, q.selector ? [q.selector] : [], !q.selector);
      const rows = plan.tests.map(({ file, reasons }) => ({
        file,
        ...(q.selector && { via: reasons[0]?.via }),
      }));
      return {
        rows,
        withheld,
        revision,
        details: {
          mode: withheld ? 'fallback' : plan.mode,
          warnings: plan.warnings.length,
          executed: false,
        },
      };
    }
    const active = await readDecisions(root, policy);
    const visible = active.filter((r) => r.selector !== '[withheld]' && r.note !== '[withheld]');
    const selected =
      q.selector && !visible.some((r) => r.selector === q.selector)
        ? taskMatches(graph, q.selector).target.id
        : q.selector;
    const rows = visible
      .filter((r) => !selected || r.selector === selected)
      .map(({ revision: at, ...row }) => ({
        ...row,
        stale: at !== revision || (row.stale === undefined ? false : row.stale),
      }));
    return { rows, withheld: active.length - visible.length, revision };
  };
}
