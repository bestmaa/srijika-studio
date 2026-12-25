import { posix } from 'node:path';
import { loadProjectImpact } from './backend/context.js';
import { architectureImpact } from './backend/architecture-impact.js';
import type { BindingPlan } from './backend/binding-plan.js';
import { backendScope } from './backend/selection.js';
import { loadBackendImpact } from './backend/workspace-impact.js';
import { publicContract, type PublicContract } from './backend/public-contract.js';
import { type ImpactCacheOptions, type SourceLink } from './backend/impact-cache.js';
import { digest, type ImpactLocation } from './backend/impact.js';
import { jsonSpans } from './backend/impact-locations.js';
import { typeScriptResolver } from './backend/typescript-resolution.js';
import { SrijikaProjectFileSystem } from './project-filesystem.js';
import type { MixedApp } from './mixed-workspace.js';

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export interface WorkspaceGraphOptions {
  cache?: 'memory' | 'off';
  onStats?: ImpactCacheOptions['onStats'];
}

async function packageInfo(
  fs: SrijikaProjectFileSystem,
  app: MixedApp,
  files: ReadonlySet<string>,
) {
  const name = 'package.json';
  if (!(await fs.isRegularFile(name))) return;
  const { source } = await fs.readText(name, 256 * 1024);
  const data: unknown = JSON.parse(source);
  if (!object(data)) throw new Error('Expected a package manifest.');
  const at = jsonSpans(name, source);
  const local = new Set<string>();
  for (const field of [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ]) {
    const deps = data[field];
    if (object(deps))
      for (const [key, value] of Object.entries(deps))
        if (typeof value === 'string' && /^(?:workspace|link|file):/.test(value)) local.add(key);
  }
  const entries = new Map<string, { file: string; at: ImpactLocation }>();
  const field = 'exports' in data ? 'exports' : 'main';
  const entry = data[field];
  const map = object(entry) && Object.keys(entry).some((key) => key.startsWith('.'));
  const exports = map ? Object.entries(entry) : [['.', entry] as const];
  if (exports.length > 256) throw new Error('Too many package entry points.');
  const resolve = typeScriptResolver({});
  if (app.kind === 'package')
    for (const [key, target] of exports) {
      if (
        typeof target !== 'string' ||
        !/^\.(?:\/[\w.-]+)*$/.test(key) ||
        !/^(?:\.\/)?[\w./-]+$/.test(target) ||
        (field === 'exports' && !target.startsWith('./')) ||
        [key, target].some((path) =>
          path.split('/').some((s) => s === '..' || s === 'node_modules'),
        )
      )
        continue;
      const resolved = resolve(name, target.startsWith('./') ? target : './' + target, files);
      const location = at(map ? [field, key] : [field]);
      if (location && resolved.kind === 'local')
        entries.set(key, { file: resolved.path, at: location });
    }
  return {
    name: typeof data['name'] === 'string' ? data['name'] : undefined,
    hash: digest(source),
    incomplete:
      !entries.size ||
      entries.size !== exports.length ||
      ['bin', 'module', 'browser', 'types', 'typesVersions', 'typings'].some((key) =>
        Object.hasOwn(data, key),
      ) ||
      ('exports' in data && 'main' in data),
    entries,
    local,
  };
}

export type ScriptObserver = (app: Readonly<MixedApp>, file: string, text: string) => void;

export async function readGraphInput(
  root: SrijikaProjectFileSystem,
  app: MixedApp,
  options: WorkspaceGraphOptions,
  onScript?: ScriptObserver,
) {
  const fs = await SrijikaProjectFileSystem.open(root.resolve(app.root));
  const links: SourceLink[] = [];
  const clients = new Map<string, string>();
  const files = new Set<string>();
  const hidden = new Set<string>();
  const scan: ImpactCacheOptions = {
    cache: options.cache ?? 'memory',
    ...(options.onStats && { onStats: options.onStats }),
    onSource(file, text, references) {
      onScript?.(app, file, text);
      files.add(file);
      for (const link of references)
        if (link.kind === 'import' || link.kind === 'request' || link.kind === 'operation')
          links.push(link);
      if (
        /^client\.(?:ts|mjs)$/.test(posix.basename(file)) &&
        text.includes('function createClient(')
      )
        clients.set(file, digest(text));
    },
  };
  let contract: PublicContract | undefined;
  let native: { plan: BindingPlan; prefix: string } | undefined;
  let limited = false;
  async function localGraph() {
    if (app.kind === 'package') {
      if (await fs.isRegularFile('package.json'))
        return (await loadProjectImpact(fs.root, undefined, { ...scan, sourcePackage: true }))
          .graph;
      limited = true;
      return { revision: digest('unsupported'), nodes: [], edges: [] };
    }
    if (app.kind === 'react' || app.kind === 'browser') {
      limited = app.kind === 'browser';
      return (await loadProjectImpact(fs.root, undefined, scan)).graph;
    }
    const scope = await backendScope(fs.root);
    limited = scope.target !== 'typescript' || scope.mode === 'architecture-only';
    if (scope.mode === 'architecture-only') {
      const { graph } = await architectureImpact(scope.apiRoot, scope.target);
      for (const item of [...graph.nodes, ...graph.edges])
        item.location = { ...item.location, file: scope.prefix + item.location.file };
      return graph;
    }
    const result = await loadBackendImpact(fs.root, undefined, scope.target, {
      ...scan,
      standalone: scope.standalone,
      onModel(model) {
        contract = publicContract(model);
        if (model.bindings && (scope.target === 'rust' || scope.target === 'python'))
          native = { plan: model.bindings, prefix: scope.prefix };
        for (const resource of model.resources)
          for (const [key, field] of Object.entries(resource.fields))
            if (field.private)
              for (const kind of ['field', 'filter'])
                hidden.add(resource.id + '/' + kind + '/' + key);
      },
    });
    if (result.apiRoot !== scope.apiRoot)
      throw new Error('Backend selection changed during workspace indexing.');
    return result.graph;
  }
  const graph = await localGraph();
  const pkg = await packageInfo(fs, app, files);
  return { app, graph, links, clients, contract, hidden, limited, pkg, native };
}

export type GraphInput = Awaited<ReturnType<typeof readGraphInput>>;
