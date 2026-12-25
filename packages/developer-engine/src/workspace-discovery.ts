import { discoverCargoTargets, type CargoReport } from './cargo-targets.js';
import { basename, dirname, posix, relative, sep } from 'node:path';
import {
  parseMixedWorkspace,
  validateMixedWorkspace,
  visibleMixedApps,
} from './mixed-workspace.js';
import { validateServiceWorkspace, type ServiceWorkspace } from './backend/workspace.js';
import {
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  SrijikaProjectFileSystem,
} from './project-filesystem.js';
import { parseSrijikaWorkspaceManifest, pathsOverlap } from './workspace.js';
import {
  checkPath,
  manifest,
  markerKind,
  workspaceMarkerKind,
  type MarkerKind,
} from './workspace-markers.js';
export { workspaceMarkers, workspaceMarkerKind } from './workspace-markers.js';

export interface DiscoveredApp {
  id: string;
  root: string;
  kind: MarkerKind | 'next' | 'vite' | 'admin' | 'service' | 'package';
  databaseRef?: string;
  owner?: string;
  contractVersion?: string;
  dependsOn?: string[];
  mount?: string;
  members?: { id: string; kind: string; root: string }[];
}
export interface WorkspaceDiscovery {
  source: 'scan' | 'project' | 'workspace' | 'service' | 'mixed';
  apps: DiscoveredApp[];
  cargo?: CargoReport;
}

const missing =
  'No marked Srijika project found. Set --project to a project with a Srijika marker or a directory containing marked apps.';

async function openRoot(start: string) {
  try {
    return await SrijikaProjectFileSystem.open(start);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      throw new Error('Project directory does not exist. Check --project or the workspace path.', {
        cause: error,
      });
    throw error;
  }
}

async function declaredApps(fs: SrijikaProjectFileSystem): Promise<WorkspaceDiscovery> {
  const { source } = await fs.readText(manifest, 256 * 1024);
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch (error) {
    throw new Error('Invalid JSON in ' + manifest + '.', { cause: error });
  }
  if (data && typeof data === 'object' && 'version' in data && data.version === 3) {
    const registry = parseMixedWorkspace(source);
    const services = await validateMixedWorkspace(fs, registry);
    const apps: DiscoveredApp[] = [];
    for (const {
      id,
      root,
      kind,
      mount,
      databaseRef,
      owner,
      contractVersion,
      dependsOn,
    } of registry.apps)
      apps.push({
        id,
        root,
        kind,
        ...(mount && { mount }),
        ...(databaseRef && { databaseRef }),
        ...(owner && { owner }),
        ...(contractVersion && { contractVersion }),
        ...(dependsOn && { dependsOn }),
        ...(kind === 'service' && { members: services.get(id)! }),
      });
    return { source: 'mixed', apps };
  }
  if (data && typeof data === 'object' && 'version' in data && data.version === 2) {
    const workspace = data as ServiceWorkspace;
    validateServiceWorkspace(workspace);
    const apps = workspace.apps.map(({ id, root, kind }) => ({ id, root, kind }));
    for (const app of apps) await fs.inspectRegularFile(app.root + '/package.json');
    return { source: 'service', apps };
  }
  const { projects } = parseSrijikaWorkspaceManifest(source);
  for (const { root } of projects) {
    checkPath(root);
    await fs.inspectRegularFile(root + '/srijika.config.json');
    await fs.inspectRegularFile(root + '/package.json');
  }
  return {
    source: 'workspace',
    apps: projects.map(({ id, root, framework }) => ({ id, root, kind: framework })),
  };
}

async function discover(fs: SrijikaProjectFileSystem): Promise<WorkspaceDiscovery> {
  const direct = await workspaceMarkerKind(fs);
  if (direct === 'workspace') return declaredApps(fs);
  if (direct)
    return { source: 'project', apps: [{ id: basename(fs.root), root: '.', kind: direct }] };

  const apps: DiscoveredApp[] = [];
  const ignored = SRIJIKA_IGNORED_PROJECT_DIRECTORIES;
  let directories = 0;
  let remaining = 65536;
  async function visit(path: string, depth: number) {
    if (depth > 12 || ++directories > 8192)
      throw new Error(
        'Workspace discovery exceeds 12 levels or 8192 directories. Select a narrower root.',
      );
    const entries = await fs.readDirectory(path, {
      maximumEntries: remaining,
      entryLimitLabel: 65536,
      ignoredSymlinkNames: ignored,
    });
    remaining -= entries.length;
    if (path) {
      const kind = markerKind(new Set(entries.filter((e) => e.isFile()).map((e) => e.name)));
      if (kind) {
        checkPath(path);
        if (apps.length === 128) throw new Error('Workspace discovery exceeds 128 applications.');
        apps.push({ id: posix.basename(path), root: path, kind });
        return;
      }
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || ignored.has(entry.name)) continue;
      const child = posix.join(path, entry.name);
      checkPath(child);
      await visit(child, depth + 1);
    }
  }
  await visit('', 0);
  apps.sort((a, b) => a.root.localeCompare(b.root));
  return { source: 'scan', apps };
}

export async function discoverWorkspaceApps(start: string, options: { cargo?: boolean } = {}) {
  const fs = await openRoot(start);
  const result = await discover(fs);
  if (result.source === 'mixed') {
    const visible = await visibleMixedApps(fs, result.apps);
    result.apps = result.apps.filter((app) => {
      const policy = visible.get(app.id);
      if (!policy) return false;
      for (const key of ['mount', 'databaseRef', 'owner', 'contractVersion'] as const) {
        const value = app[key];
        if (value && !policy.allowsText(value)) delete app[key];
      }
      if (app.dependsOn)
        app.dependsOn = app.dependsOn.filter((id) => visible.has(id) && policy.allowsText(id));
      if (app.members)
        app.members = app.members.filter(
          (m) => policy.allowsPath(m.root) && policy.allowsText(m.id),
        );
      return true;
    });
  }
  if (options.cargo) result.cargo = await discoverCargoTargets(start);
  return result;
}

export function discoveryGuidance(result: WorkspaceDiscovery) {
  if (!result.apps.length) return missing;
  if (result.source === 'mixed')
    return 'Select one registered root with context --app <id>. Use the service ID for its complete graph.';
  if (result.source === 'service')
    return 'Use the service workspace root with --project and workspace-relative file selectors.';
  if (result.source === 'project') return 'Use this project root with --project.';
  return 'Choose one app with context --app <id> or --app ./<relative-root>. Use --project for a nested workspace.';
}

// Check every enclosing registry so a nearer manifest cannot mask a service member.
export async function backendRootConflict(root: string) {
  let directory = root;
  while (dirname(directory) !== directory) {
    directory = dirname(directory);
    const parent = await SrijikaProjectFileSystem.open(directory);
    if (!(await parent.isRegularFile(manifest))) continue;
    const path = relative(parent.root, root).split(sep).join('/');
    checkPath(path);
    if ((await workspaceMarkerKind(parent)) !== 'workspace')
      throw new Error('Workspace marker changed. Repeat workspace discover.');
    const report = await declaredApps(parent);
    if (
      report.source === 'mixed' &&
      report.apps.some((app) => app.root === path && (app.kind === 'api' || app.kind === 'service'))
    )
      continue;
    if (report.apps.some((app) => pathsOverlap(app.root, path)))
      return report.source === 'service'
        ? 'Select the service workspace root with --project to inspect the complete graph.'
        : 'The selected backend overlaps a declared workspace project. Select an independent root.';
  }
}

async function checkedBackendRoot(root: string) {
  const conflict = await backendRootConflict(root);
  if (conflict) throw new Error(conflict);
  return root;
}

export async function resolveContextRoot(start: string, app?: string) {
  return (await resolveContextSelection(start, app)).root;
}

export async function resolveContextSelection(start: string, app?: string) {
  const fs = await openRoot(start);
  const report = await discover(fs);
  if (!app && report.source === 'service')
    return {
      root: await checkedBackendRoot(fs.root),
      kind: 'service' as const,
      source: report.source,
    };
  const matches =
    !app && report.source === 'project'
      ? report.apps
      : report.apps.filter(
          ({ root, id }) =>
            app === id || (report.source !== 'mixed' && app === root) || app === './' + root,
        );
  if (matches.length === 1 && report.source !== 'service') {
    const selected = matches[0]!;
    if (selected.kind === 'workspace')
      throw new Error('Select the nested workspace using --project ' + selected.root + '.');
    const path = fs.resolve(selected.root);
    if (report.source !== 'project' && report.source !== 'mixed') {
      const kind = await workspaceMarkerKind(fs, selected.root);
      if (kind !== (report.source === 'workspace' ? 'react' : selected.kind))
        throw new Error('Project marker changed. Repeat workspace discover.');
    }
    const kind = selected.kind;
    const root = kind === 'api' || kind === 'service' ? await checkedBackendRoot(path) : path;
    return { root, kind, source: report.source };
  }
  const list = report.apps
    .slice(0, 12)
    .map(({ id, root, kind }) => id + ' (' + kind + ', ' + root + ')');
  if (report.apps.length > list.length) list.push('… see workspace discover for all apps');
  const problem = !app ? '' : matches.length > 1 ? 'Ambiguous app. ' : 'Invalid app selection. ';
  throw new Error(problem + discoveryGuidance(report) + (list.length ? ' ' + list.join(', ') : ''));
}
