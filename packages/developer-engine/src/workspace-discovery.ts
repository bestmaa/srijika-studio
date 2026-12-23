import { basename, posix } from 'node:path';
import { validateServiceWorkspace, type ServiceWorkspace } from './backend/workspace.js';
import {
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  SrijikaProjectFileSystem,
} from './project-filesystem.js';
import { findSrijikaWorkspaceRoot, parseSrijikaWorkspaceManifest } from './workspace.js';

const manifest = 'srijika.workspace.json';
export const workspaceMarkers = [
  ['workspace', manifest],
  ['browser', 'srijika.browser.json'],
  ['react', 'srijika.config.json'],
  ['api', 'srijika.database.json'],
  ['api', 'srijika.backend.json'],
  ['api', 'srijika.bindings.json'],
  ['api', 'srijika.rust.json'],
  ['api', 'srijika.go.json'],
  ['api', 'srijika.python.json'],
] as const;

type MarkerKind = (typeof workspaceMarkers)[number][0];
export interface DiscoveredApp {
  id: string;
  root: string;
  kind: MarkerKind | 'next' | 'vite' | 'admin';
}
export interface WorkspaceDiscovery {
  source: 'scan' | 'project' | 'workspace' | 'service';
  apps: DiscoveredApp[];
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

function checkPath(path: string) {
  if (path.length > 512 || /[\p{Cc}\\:]/u.test(path))
    throw new Error('Workspace discovery requires portable project-relative paths.');
}

async function declaredApps(fs: SrijikaProjectFileSystem): Promise<WorkspaceDiscovery> {
  const { source } = await fs.readText(manifest, 256 * 1024);
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch (error) {
    throw new Error('Invalid JSON in ' + manifest + '.', { cause: error });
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

function markerKind(files: Set<string>): MarkerKind | undefined {
  const kinds = new Set(
    workspaceMarkers.filter(([, file]) => files.has(file)).map(([kind]) => kind),
  );
  // Service workspaces also save the backend selection alongside the manifest.
  if (kinds.has('workspace')) kinds.delete('api');
  if (kinds.size > 1)
    throw new Error('Ambiguous project markers. Select a project root with one application kind.');
  return [...kinds][0];
}

export async function workspaceMarkerKind(fs: SrijikaProjectFileSystem, path = '') {
  const files = new Set<string>();
  for (const [, file] of workspaceMarkers)
    if (await fs.isRegularFile(posix.join(path, file))) files.add(file);
  return markerKind(files);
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

export async function discoverWorkspaceApps(start: string) {
  return discover(await openRoot(start));
}

export function discoveryGuidance(result: WorkspaceDiscovery) {
  if (!result.apps.length) return missing;
  if (result.source === 'service')
    return 'Use the service workspace root with --project and workspace-relative file selectors.';
  if (result.source === 'project') return 'Use this project root with --project.';
  return 'Choose one app with context --app <id> or --app ./<relative-root>. Use --project for a nested workspace.';
}

export async function resolveContextRoot(start: string, app?: string) {
  const fs = await openRoot(start);
  const report = await discover(fs);
  if (!app && report.source === 'service') return fs.root;
  const matches =
    !app && report.source === 'project'
      ? report.apps
      : report.apps.filter(({ root, id }) => app === id || app === root || app === './' + root);
  if (matches.length === 1 && report.source !== 'service') {
    const selected = matches[0]!;
    if (selected.kind === 'workspace')
      throw new Error('Select the nested workspace using --project ' + selected.root + '.');
    const path = fs.resolve(selected.root);
    if (report.source !== 'project') {
      const kind = await workspaceMarkerKind(fs, selected.root);
      if (kind !== (report.source === 'workspace' ? 'react' : selected.kind))
        throw new Error('Project marker changed. Repeat workspace discover.');
    }
    if (selected.kind === 'api') {
      const workspace = await findSrijikaWorkspaceRoot(path).catch((error: unknown) => {
        if (
          error instanceof Error &&
          error.message.startsWith('No srijika.workspace.json was found')
        )
          return;
        throw error;
      });
      if (workspace)
        throw new Error(
          'Select the service workspace root with --project to inspect the complete graph.',
        );
    }
    return path;
  }
  const list = report.apps
    .slice(0, 12)
    .map(({ id, root, kind }) => id + ' (' + kind + ', ' + root + ')');
  if (report.apps.length > list.length) list.push('… see workspace discover for all apps');
  const problem = !app ? '' : matches.length > 1 ? 'Ambiguous app. ' : 'Invalid app selection. ';
  throw new Error(problem + discoveryGuidance(report) + (list.length ? ' ' + list.join(', ') : ''));
}
