import { inspectModuleImpact, planModuleDeparture } from './backend/modules/lifecycle/departure.js';
import { readInstallation } from './backend/modules/lifecycle/inspection.js';
import { planModuleActivation } from './backend/modules/activation/index.js';
import { protectedModules } from './backend/modules/activation/state.js';
import { planFeatures } from './backend/modules/features.js';
import { isModule, moduleSupport } from './backend/modules/index.js';
import { planFeatureExport, planArchiveInstall } from './backend/modules/portable/index.js';
import { inspectPortableModuleReceipts } from './backend/modules/portable/archive/inventory.js';
import { digest } from './backend/modules/files.js';
import { disclosurePolicy, type DisclosurePolicy } from './disclosure.js';
import { discoverWorkspaceApps } from './workspace-discovery.js';
import type { QueryData, QueryProject } from './project-query-sources.js';
import type { ProjectQuery } from './project-queries.js';

export const moduleQueries = ['modules.inventory', 'modules.plan', 'modules.evidence'] as const;
export const isModuleQuery = (id: string) => moduleQueries.some((query) => query === id);

function selection(selector: string) {
  const slash = selector.indexOf('/');
  return [selector.slice(0, slash), selector.slice(slash + 1)] as const;
}

export function validModuleSelector(id: string, selector: string | undefined) {
  if (id === 'modules.inventory')
    return !selector || /^(@[a-z][a-z0-9_-]{0,63}\/)?[a-z][a-z0-9_-]{0,63}$/u.test(selector);
  if (!selector || !selector.includes('/')) return false;
  const [action, value] = selection(selector);
  if (action === 'extract' || (action === 'install' && value.endsWith('.sjm'))) {
    return (
      value.length <= 512 &&
      value.split('/').every((segment) => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$/u.test(segment))
    );
  }
  return (
    (id === 'modules.evidence'
      ? ['remove', 'eject']
      : ['install', 'enable', 'disable', 'remove', 'eject']
    ).includes(action) && isModule(value)
  );
}

type Row = {
  kind: string;
  path?: string;
  related?: string;
  [field: string]: unknown;
};

function allowed(value: unknown, policy: DisclosurePolicy): boolean {
  if (typeof value === 'string') return policy.allowsText(value);
  if (Array.isArray(value)) return value.every((item) => allowed(item, policy));
  if (value && typeof value === 'object')
    return Object.values(value).every((item) => allowed(item, policy));
  return true;
}

async function modulePolicy(project: QueryProject, parent: DisclosurePolicy, paths: string[] = []) {
  const { fs, kind } = project;
  const apps =
    kind === 'mixed' || kind === 'service'
      ? (await discoverWorkspaceApps(fs.root)).apps.flatMap((app) =>
          app.members
            ? [
                app,
                ...app.members.map((member) => ({ ...member, root: app.root + '/' + member.root })),
              ]
            : [app],
        )
      : [];
  const scopes = await Promise.all(
    apps.map(async (app) => ({ ...app, policy: await disclosurePolicy(fs.resolve(app.root)) })),
  );
  const allowsPath = (path: string) =>
    parent.allowsPath(path) &&
    scopes.every(({ root, policy }) => {
      if (path === root) return policy.allowsText(root);
      return !path.startsWith(root + '/') || policy.allowsPath(path.slice(root.length + 1));
    });
  const policies = [
    parent,
    ...scopes
      .filter((app) => !paths.length || paths.some((path) => path.startsWith(app.root + '/')))
      .map((app) => app.policy),
  ];
  return {
    app: apps.find((app) => app.kind === 'api')?.id,
    allowsPath,
    allowsValue: (value: unknown) => policies.every((policy) => allowed(value, policy)),
    revision: digest(
      JSON.stringify(scopes.map(({ id, root, policy }) => [id, root, policy.revision])),
    ),
  };
}

const blockerRows = (messages: string[]): Row[] =>
  messages.map((message) => ({ kind: 'blocker', message }));
const files = (rows: { path: string; status?: string }[]): Row[] =>
  rows.map(({ path, status }) => ({ kind: 'file', path, ...(status && { status }) }));

async function bundled(project: QueryProject, q: ProjectQuery, app: string | undefined) {
  const { fs, kind } = project;
  if (kind !== 'service' && kind !== 'api') throw new Error();
  const options = app === undefined ? {} : { app };
  const snapshot = await readInstallation(fs.root, options);
  if (snapshot.fs.root !== fs.root) throw new Error();
  const { report, current, hashes } = snapshot;
  const revision = digest(JSON.stringify([current, hashes, snapshot.selection]));
  if (q.id === 'modules.inventory') {
    const rows: Row[] = moduleSupport()
      .filter(({ name }) => !q.selector || name === q.selector)
      .map(({ name, version, targets }) => {
        const entry = report.modules.find((item) => item.name === name);
        const ownership = entry?.ejected ? 'project' : entry ? 'managed' : 'available';
        const mutable = ownership === 'managed' && !protectedModules.has(name);
        const capability = targets[report.target];
        return {
          kind: 'module',
          name,
          ownership,
          installedVersion: entry?.version ?? null,
          availableVersion: version,
          enabled: entry?.enabled ?? null,
          retainsResources: report.retained.includes(name),
          capability,
          actions: {
            install: !entry && capability.kind !== 'unsupported',
            enable: mutable && (report.lifecycle?.enable ?? true) && !entry?.enabled,
            disable: mutable && (report.lifecycle?.disable ?? true) && !!entry?.enabled,
            remove: mutable && (report.lifecycle?.remove ?? true),
            eject: mutable && (report.lifecycle?.eject ?? true),
          },
        };
      });
    return { rows, details: { target: report.target, app: report.app }, revision };
  }
  const [action, name] = selection(q.selector!);
  const summarize = (rows: Row[], blocked: boolean, extraRevision: string | null = null) => ({
    rows,
    details: { action, name, target: report.target, app: report.app, blocked },
    revision: digest(JSON.stringify([revision, extraRevision])),
  });
  if (action === 'eject' || action === 'remove') {
    const impact = await inspectModuleImpact(fs.root, name, action, options);
    const blocked = impact.blockers.length > 0;
    if (q.id === 'modules.evidence') {
      const rows: Row[] = [
        ...impact.dependencies.map((name) => ({ kind: 'prerequisite', name })),
        ...impact.consumers.map((name) => ({ kind: 'dependent', name })),
        ...impact.exclusive.map(({ path, status }) => ({
          kind: 'owned-source',
          path,
          status,
          ownership: report.modules.find((entry) => entry.name === impact.module)?.ejected
            ? 'project'
            : 'managed',
        })),
        ...impact.shared.map((path) => ({ kind: 'shared-source', path })),
        ...impact.resources.map((path) => ({ kind: 'retained-resource', path })),
        ...blockerRows(impact.blockers),
      ];
      return summarize(rows, blocked);
    }
    const plan = blocked ? undefined : await planModuleDeparture(fs.root, name, action, options);
    return summarize(
      [...blockerRows(impact.blockers), ...files(plan?.files ?? [])],
      blocked,
      plan?.planId,
    );
  }
  if (action === 'enable' || action === 'disable') {
    try {
      const plan = await planModuleActivation(fs.root, name, action, options);
      return summarize(files(plan.files), false, plan.planId);
    } catch (error) {
      // Expected transition refusals identify installed modules or validated source paths.
      if (
        !(error instanceof Error) ||
        !/^(Cannot |Identity, |Module is not installed|No module installation|Ejected modules|Missing (?:or modified module dispatcher|module source)|Active module)/u.test(
          error.message,
        )
      )
        throw error;
      return summarize(blockerRows([error.message]), true);
    }
  }
  const plan = await planFeatures(fs.root, [name], options);
  return summarize(
    [
      ...blockerRows(plan.blockers),
      ...files(plan.files),
      ...(plan.migration?.resources.map((name) => ({ kind: 'migration-resource', name })) ?? []),
    ],
    !!plan.blockers.length,
    plan.planId,
  );
}

async function portable(project: QueryProject, q: ProjectQuery, action: string, path: string) {
  const evidence = q.id === 'modules.evidence';
  if (action === 'extract') {
    const plan = await planFeatureExport(project.fs.root, path);
    const rows: Row[] = [
      ...blockerRows(plan.blockers),
      ...(evidence
        ? plan.edges.map(({ path, related, line, kind }) => ({
            kind,
            path,
            ...(related && { related }),
            line,
          }))
        : files(plan.files)),
    ];
    return {
      rows,
      details: { action, blocked: !!plan.blockers.length },
      revision: digest(JSON.stringify([plan])),
    };
  }
  const plan = await planArchiveInstall(project.fs.root, path);
  const { manifest, blockers, target } = plan;
  return {
    rows: [
      ...blockerRows(blockers),
      ...(evidence
        ? manifest.dependencies.map(({ name, version }) => ({
            kind: 'prerequisite',
            name,
            version,
          }))
        : [
            ...files(manifest.files),
            ...manifest.resources.map((name) => ({ kind: 'resource', name })),
          ]),
    ],
    details: { action, target, blocked: !!blockers.length },
    revision: digest(JSON.stringify([plan.sha256, plan.planId])),
  };
}

export async function moduleQuerySource(
  project: QueryProject,
  q: ProjectQuery,
  parent: DisclosurePolicy,
): Promise<QueryData> {
  const [action, value] = q.selector ? selection(q.selector) : ['', ''];
  const path =
    action === 'extract' || (action === 'install' && value.endsWith('.sjm')) ? value : '';
  const policy = await modulePolicy(project, parent, path ? [path] : []);
  if (path && !policy.allowsPath(path)) return { rows: [], withheld: 1, revision: policy.revision };
  const data: { rows: Row[]; details: unknown; revision: string } = path
    ? await portable(project, q, action, path)
    : await installedOrPlan();
  const rows = data.rows.filter(
    (row) =>
      (!row.path || policy.allowsPath(row.path)) &&
      (!row.related || policy.allowsPath(row.related)) &&
      policy.allowsValue(row),
  );
  if ((await modulePolicy(project, parent, path ? [path] : [])).revision !== policy.revision)
    throw new Error();
  return {
    rows,
    withheld: data.rows.length - rows.length,
    ...(policy.allowsValue(data.details) && { details: data.details }),
    revision: digest(JSON.stringify([policy.revision, data.revision])),
  };

  async function installedOrPlan() {
    if (q.id !== 'modules.inventory') return bundled(project, q, policy.app);
    const bundledData =
      project.kind === 'api' || project.kind === 'service'
        ? await bundled(project, q, policy.app).catch(() => ({
            rows: [
              { kind: 'blocker', message: 'Check the local backend and module lock.' },
            ] as Row[],
            details: undefined,
            revision: '',
          }))
        : { rows: [], details: undefined, revision: '' };
    const receipts = await inspectPortableModuleReceipts(project.fs.root);
    const installed = receipts.filter(
      ({ manifest }) => !q.selector || manifest.name === q.selector,
    );
    return {
      ...bundledData,
      rows: [
        ...bundledData.rows,
        ...installed.map(({ app, path, feature, manifest }) => ({
          kind: 'module',
          app,
          path,
          related: feature,
          name: manifest.name,
          installedVersion: manifest.version,
          ownership: 'portable',
          capability: manifest.targets,
        })),
      ],
      revision: digest(
        JSON.stringify([bundledData.revision, installed.map((entry) => entry.integrity)]),
      ),
    };
  }
}
