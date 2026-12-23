import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { findSrijikaWorkspaceRoot } from '../workspace.js';
import { serviceWorkspaceAt } from './workspace.js';
import {
  choiceFile,
  workspaceChoice,
  type WorkspaceChoice,
  type WorkspaceTarget,
} from './workspace-choice.js';
import { architectureImpact } from './architecture-impact.js';
import { loadBackendImpact } from './workspace-impact.js';
import type { BackendTarget } from './binding-plan.js';
import type { BackendImpactGraph, ImpactNode } from './impact.js';

class ScopeError extends Error {}
export function scopeFailure(error: unknown) {
  return error instanceof ScopeError ? error.message : undefined;
}
export const backendMarkers = [
  'srijika.workspace.json',
  choiceFile,
  'srijika.database.json',
  'srijika.bindings.json',
  'srijika.rust.json',
  'srijika.go.json',
  'srijika.python.json',
];
export interface BackendScope {
  target: WorkspaceTarget;
  mode: WorkspaceChoice['mode'];
  apiRoot: string;
  prefix: string;
  standalone: boolean;
}
function supported(value: unknown): WorkspaceTarget {
  if (value === 'typescript' || value === 'go' || value === 'rust' || value === 'python')
    return value;
  throw new ScopeError('No analyzer for this target. Choose typescript, rust, go or python.');
}

async function savedChoice(fs: SrijikaProjectFileSystem) {
  if (!(await fs.isRegularFile(choiceFile))) return;
  const content = await fs.readText(choiceFile, 64 * 1024);
  try {
    return workspaceChoice(JSON.parse(content.source), true);
  } catch {
    throw new ScopeError('Check the selected backend in srijika.backend.json.');
  }
}

async function selection(fs: SrijikaProjectFileSystem, requested?: BackendTarget) {
  const [bindings, db, go, rust, python] = await Promise.all(
    [
      'srijika.bindings.json',
      'srijika.database.json',
      'srijika.go.json',
      'srijika.rust.json',
      'srijika.python.json',
    ].map((file) => fs.isRegularFile(file)),
  );
  if (bindings) {
    const { source } = await fs.readText('srijika.bindings.json', 256 * 1024);
    let config: unknown;
    try {
      config = JSON.parse(source);
    } catch {
      throw new ScopeError('Check the JSON in srijika.bindings.json.');
    }
    if (
      config &&
      typeof config === 'object' &&
      'targets' in config &&
      config.targets &&
      typeof config.targets === 'object'
    ) {
      const names = Object.keys(config.targets);
      if (names.length > 1 && !requested)
        throw new ScopeError('Select a target for this multi-target API.');
      const target = supported(requested ?? names[0]);
      if (!names.includes(target))
        throw new ScopeError('The requested target has no binding registry.');
      return { target, mode: 'managed' as const };
    }
  }
  const choices: WorkspaceTarget[] = [];
  if (go) choices.push('go');
  if (rust) choices.push('rust');
  if (python) choices.push('python');
  if (!choices.length) {
    if (!db && !bindings) throw new ScopeError('No initialized backend at the selected root.');
    choices.push('typescript');
  }
  if (choices.length > 1 && !requested)
    throw new ScopeError('Choose a target for this multi-target API.');
  const target = supported(requested ?? choices[0]);
  if (!choices.includes(target))
    throw new ScopeError('Target does not match the selected project.');
  return {
    target,
    mode: db || bindings ? ('managed' as const) : ('architecture-only' as const),
  };
}

export async function backendScope(root: string, requested?: BackendTarget): Promise<BackendScope> {
  const fs = await SrijikaProjectFileSystem.open(root);
  const parent = await findSrijikaWorkspaceRoot(fs.root).catch((error: unknown) => {
    if (error instanceof Error && error.message.startsWith('No srijika.workspace.json was found'))
      return;
    throw new ScopeError('Cannot verify the service workspace boundary.');
  });
  if (parent && parent !== fs.root) throw new ScopeError('Select the service workspace root.');
  const workspace = await fs.isRegularFile('srijika.workspace.json');
  const entry = workspace
    ? await serviceWorkspaceAt(fs.root).catch(() => {
        throw new ScopeError('Check the service workspace and its API.');
      })
    : null;
  const api = entry?.workspace.apps.find((app) => app.kind === 'api');
  if (workspace && (!api || entry?.root !== fs.root))
    throw new ScopeError('Check the service workspace and its API.');
  const apiRoot = api ? fs.resolve(api.root) : fs.root;
  const choice = entry?.choice ?? (await savedChoice(fs));
  const { target, mode } =
    choice ?? (await selection(await SrijikaProjectFileSystem.open(apiRoot), requested));
  if (requested && requested !== target)
    throw new ScopeError('Target does not match the selected project.');
  return { target, mode, apiRoot, prefix: api ? api.root + '/' : '', standalone: !workspace };
}

const sensitive =
  /(?:^|\/)(?:\.env(?:\.[^/]*)?|\.git|\.ssh|\.npmrc|\.netrc|credentials(?:\.[^/]*)?|[^/]+\.(?:key|pem|pfx))(?:$|\/)|(?:bearer|basic)\s+\S+|(?:password|token|secret|api[_-]?key|authorization)\s*[:=]\s*\S+|[a-z]+:\/\/|[\r\n\0]/iu;
export function validSelection(value: string) {
  return (
    !!value && !sensitive.test(value) && !/(?:^|[\\/])\.\.(?:[\\/]|$)|[\\]|^[a-z]:/iu.test(value)
  );
}

function visibleGraph(graph: BackendImpactGraph, prefix: string) {
  const nodes = graph.nodes.filter(
    (n) =>
      [n.id, n.label, n.location.file, n.app ?? ''].every((v) => !sensitive.test(v)) &&
      validSelection(n.location.file),
  );
  const ids = new Set(nodes.map((n) => n.id));
  const edges = graph.edges.filter(
    (e) => ids.has(e.from) && ids.has(e.to) && validSelection(e.location.file),
  );
  const project = <T extends { location: ImpactNode['location'] }>(item: T) =>
    prefix ? { ...item, location: { ...item.location, file: prefix + item.location.file } } : item;
  return {
    revision: graph.revision,
    nodes: nodes.map(project),
    edges: edges.map((e) =>
      project(sensitive.test(e.reason) ? { ...e, reason: 'Declared connection' } : e),
    ),
  };
}

export async function inspectGraph(root: string, target?: WorkspaceTarget) {
  const scope = await backendScope(root, target);
  const architecture = scope.mode === 'architecture-only';
  const snapshot = architecture
    ? await architectureImpact(scope.apiRoot, scope.target)
    : await loadBackendImpact(root, undefined, scope.target, { standalone: scope.standalone });
  if (!architecture && (!('apiRoot' in snapshot) || snapshot.apiRoot !== scope.apiRoot))
    throw new ScopeError('The backend selection changed. Reconnect to the project.');
  const graph = visibleGraph(snapshot.graph, architecture ? scope.prefix : '');
  const backend = { target: scope.target, mode: scope.mode, readOnly: architecture };
  const details = target !== undefined || scope.target !== 'typescript' || scope.mode !== 'managed';
  const filtered =
    graph.nodes.length !== snapshot.graph.nodes.length ||
    graph.edges.length !== snapshot.graph.edges.length;
  return { scope, graph, backend, details, filtered };
}
