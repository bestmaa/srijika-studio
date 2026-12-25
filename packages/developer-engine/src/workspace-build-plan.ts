import { authorizedWorktree } from './build-worktree.js';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import ts from 'typescript';
import { digest } from './backend/impact.js';
import { backendScope } from './backend/selection.js';
import { disclosurePolicy } from './disclosure.js';
import { parseMixedWorkspace, validateMixedWorkspace, type MixedApp } from './mixed-workspace.js';
import {
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  SrijikaProjectFileSystem,
} from './project-filesystem.js';
import { readBatches } from './source-batches.js';
import type { SrijikaPackageManager } from './types.js';
import { loadWorkspaceGraph } from './workspace-graph.js';
import { checkPath, manifest } from './workspace-markers.js';
import { SRIJIKA_PACKAGE_VERSION } from './workspace.js';

const toolchain = [
  'workspace-build-v1',
  'openapi-v1',
  SRIJIKA_PACKAGE_VERSION,
  ts.version,
  process.version,
  process.platform,
  process.arch,
] as const;
export const configInput =
  /^(?:package\.json|(?:tsconfig|jsconfig)(?:\..+)?\.json|.*\.lockb?|.*-lock\.(?:json|ya?ml)|pnpm-workspace\.yaml|\.npmrc|\.yarnrc(?:\.yml)?|.*\.config\.[cm]?[jt]s|srijika[.-].*\.json|Cargo\.toml|go\.(?:mod|sum|work)|pyproject\.toml)$/iu;

export interface WorkspaceBuildPlanOptions {
  cache?: 'local' | 'off';
  cacheFrom?: string;
  changed?: readonly string[];
  full?: boolean;
}

interface ScriptStep {
  manager: SrijikaPackageManager;
  script: 'typecheck' | 'build';
  lifecycle: readonly string[];
}

export interface WorkspaceBuildTarget {
  id: string;
  root: string;
  kind: MixedApp['kind'];
  inputRevision: string;
  dependencies: readonly string[];
  reasons: readonly string[];
  check: readonly string[];
  typecheck?: ScriptStep;
  build: 'openapi' | 'script' | 'manual' | 'check-only';
  buildScript?: ScriptStep;
  output?: { root: string; files: readonly string[] };
}

export function validatedPaths(options: WorkspaceBuildPlanOptions) {
  const paths = [...new Set(options.changed ?? [])].sort();
  if (paths.length > 64 || (options.full && paths.length))
    throw new Error('Supply up to 64 changed paths or select full verification.');
  for (const file of paths) {
    checkPath(file);
    if (
      file.split('/').some((part) => !part || part === '.' || part === '..') ||
      file.startsWith('-')
    )
      throw new Error('Use exact workspace-relative paths for changes.');
  }
  return paths;
}

export async function buildInputs(fs: SrijikaProjectFileSystem) {
  const files = await fs.walkFiles([''], {
    maximumFiles: 8192,
    maximumEntries: 65536,
    maximumDirectories: 8192,
    maximumDepth: 24,
    ignoredDirectoryNames: SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
    allowIgnoredDirectorySymlinks: true,
  });
  const hashes = new Map<string, string>();
  let bytes = 0;
  for await (const { file, data, size } of readBatches(
    // A linked checkout uses a root pointer file where the primary checkout uses a directory.
    files
      .map(({ relativePath }) => relativePath)
      .filter((file) => file !== '.git')
      .sort(),
    async (file) => ({ file, ...(await fs.readBytes(file, 8 * 1024 * 1024)) }),
  )) {
    bytes += size;
    if (bytes > 128 * 1024 * 1024) throw new Error('Workspace build inputs exceed 128 MiB.');
    hashes.set(file, createHash('sha256').update(data).digest('hex'));
  }
  return { hashes, revision: digest(JSON.stringify([...hashes])) };
}

async function packageJson(fs: SrijikaProjectFileSystem, file: string) {
  if (!(await fs.isRegularFile(file))) return {};
  const { source } = await fs.readText(file, 256 * 1024);
  const value: unknown = JSON.parse(source);
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Expected a package manifest for workspace build planning.');
  return value as { packageManager?: unknown; scripts?: Record<string, unknown> };
}

function manager(value: unknown): SrijikaPackageManager | undefined {
  const name = typeof value === 'string' ? value.split('@')[0] : undefined;
  return name === 'npm' || name === 'pnpm' || name === 'yarn' || name === 'bun' ? name : undefined;
}

function script(
  config: Awaited<ReturnType<typeof packageJson>>,
  fallback: SrijikaPackageManager,
  perform: ScriptStep['script'],
  allows: (text: string) => boolean,
): ScriptStep | undefined {
  const names = ['pre' + perform, perform, 'post' + perform];
  if (typeof config.scripts?.[perform] !== 'string') return;
  const steps = names.flatMap((name) => {
    const value = config.scripts?.[name];
    return typeof value === 'string' && value.trim() ? [name + ': ' + value] : [];
  });
  if (!steps.length || !steps.every(allows)) return;
  return { manager: manager(config.packageManager) ?? fallback, script: perform, lifecycle: steps };
}

export async function prepareWorkspaceBuild(root: string, options: WorkspaceBuildPlanOptions = {}) {
  const changed = validatedPaths(options);
  const fs = await SrijikaProjectFileSystem.open(root);
  if (options.cache !== undefined && !['local', 'off'].includes(options.cache))
    throw new Error('Choose cache local or off.');
  if (options.cacheFrom !== undefined && (!options.cacheFrom || options.cache !== 'local'))
    throw new Error('Use --cache local with --cache-from and a trusted worktree path.');
  const sourceCache =
    options.cacheFrom && (await authorizedWorktree(fs.root, options.cacheFrom)).root;
  const registryFile = await fs.readText(manifest, 256 * 1024);
  const registry = parseMixedWorkspace(registryFile.source);
  await validateMixedWorkspace(fs, registry);
  const parent = await disclosurePolicy(fs.root);
  const children = new Map(
    await Promise.all(
      registry.apps.map(
        async (app) => [app.id, await disclosurePolicy(fs.resolve(app.root))] as const,
      ),
    ),
  );
  const policyRevisions = [
    parent.revision,
    ...registry.apps.map(({ id }) => children.get(id)!.revision),
  ];
  const source = await buildInputs(fs);
  const graph = await loadWorkspaceGraph(fs.root, { cache: 'off' }).catch(() => undefined);
  const owningApp = (file: string) => registry.apps.find((app) => file.startsWith(app.root + '/'));
  const visible = (file: string) => {
    const app = owningApp(file);
    return (
      parent.allowsPath(file) &&
      (!app || children.get(app.id)!.allowsPath(file.slice(app.root.length + 1)))
    );
  };
  const projects = registry.apps.filter(
    (app) =>
      parent.allowsPath(app.root) &&
      parent.allowsText(app.id) &&
      children.get(app.id)!.allowsText(app.id),
  );
  const rootsById = new Map(registry.apps.map((app) => [app.id, app.root]));
  const reasons = new Map<string, Set<string>>();
  function select(id: string, reason: string) {
    const set = reasons.get(id) ?? new Set();
    set.add(reason);
    reasons.set(id, set);
  }

  const callers = new Map<string, string[]>();
  const direct = new Map<string, Set<string>>();
  const nodes = new Map(graph?.nodes.map((node) => [node.id, node]));
  const atFile = new Map<string, string[]>();
  for (const node of nodes.values()) {
    const ids = atFile.get(node.location.file) ?? [];
    ids.push(node.id);
    atFile.set(node.location.file, ids);
  }
  for (const edge of graph?.edges ?? []) {
    const list = callers.get(edge.to) ?? [];
    list.push(edge.from);
    callers.set(edge.to, list);
    const from = nodes.get(edge.from)!.app;
    const to = nodes.get(edge.to)!.app;
    if (from !== to) {
      const needs = direct.get(from) ?? new Set<string>();
      needs.add(to);
      direct.set(from, needs);
    }
  }

  const uncertainGraph =
    !graph || graph.requiresFullVerification || projects.length !== registry.apps.length;
  let fallback = uncertainGraph;
  if (!options.full && changed.length && !fallback) {
    for (const path of changed) {
      const app = owningApp(path);
      const seeds = atFile.get(path);
      if (
        !app ||
        !source.hashes.has(path) ||
        !visible(path) ||
        configInput.test(basename(path)) ||
        !seeds?.length
      ) {
        fallback = true;
        break;
      }
      select(app.id, 'Changed file ' + path);
      const reached = new Set(seeds);
      // Declared links describe entire roots, including edits outside a public operation.
      if (registry.apps.some((other) => other.dependsOn?.includes(app.id)))
        reached.add(app.id + '::mixed/root');
      for (const id of reached) {
        const node = nodes.get(id)!;
        if (node.app !== app.id) select(node.app, 'Depends on changed file ' + path);
        for (const caller of callers.get(id) ?? []) reached.add(caller);
      }
    }
  }
  const full = !!options.full || !changed.length || fallback;
  if (full) {
    reasons.clear();
    for (const app of projects)
      select(
        app.id,
        fallback ? 'Unresolved inputs require full verification.' : 'Full release verification.',
      );
  }

  const rootInputs = [...source.hashes].filter(([file]) => !owningApp(file));
  const appInputs = new Map<string, [string, string][]>();
  for (const row of source.hashes) {
    const app = owningApp(row[0]);
    if (app) {
      const list = appInputs.get(app.id) ?? [];
      list.push(row);
      appInputs.set(app.id, list);
    }
  }
  const rootPackage = await packageJson(fs, 'package.json');
  const defaultManager =
    manager(rootPackage.packageManager) ??
    (source.hashes.has('pnpm-lock.yaml')
      ? 'pnpm'
      : source.hashes.has('yarn.lock')
        ? 'yarn'
        : 'npm');
  const byId = new Map<string, WorkspaceBuildTarget>();
  for (const app of projects) {
    const selectedReasons = reasons.get(app.id);
    if (!selectedReasons) continue;
    const dependencies = new Set(direct.get(app.id));
    for (const dependency of dependencies)
      for (const upstream of direct.get(dependency) ?? []) dependencies.add(upstream);
    dependencies.delete(app.id);
    const needs = [...dependencies].sort();
    const inputRevision = digest(
      JSON.stringify([
        toolchain,
        rootInputs,
        policyRevisions,
        [app.id, app.root, appInputs.get(app.id)],
        (uncertainGraph ? [...rootsById.keys()].sort() : needs).map((id) => [
          id,
          rootsById.get(id),
          appInputs.get(id),
        ]),
      ]),
    );
    const child = children.get(app.id)!;
    const allows = (text: string) => parent.allowsText(text) && child.allowsText(text);
    const pkg = await packageJson(fs, app.root + '/package.json');
    const typecheck = script(pkg, defaultManager, 'typecheck', allows);
    const buildScript = script(pkg, defaultManager, 'build', allows);
    const backend =
      app.kind === 'api'
        ? await backendScope(fs.resolve(app.root)).catch(() => undefined)
        : undefined;
    const checks =
      app.kind === 'api'
        ? ['backend architecture', 'backend declarations']
        : app.kind === 'react'
          ? ['ownership', 'visual compatibility', 'typecheck']
          : app.kind === 'package'
            ? ['typecheck']
            : app.kind === 'browser'
              ? ['browser rules']
              : ['service verification'];
    if (app.kind === 'api' && typecheck) checks.push('typecheck');
    const outputPath = app.root + '/.srijika/build/' + inputRevision;
    const output =
      backend?.target === 'typescript' &&
      backend.mode !== 'architecture-only' &&
      visible(outputPath + '/openapi.json')
        ? { root: outputPath, files: ['openapi.json'] }
        : undefined;
    const build = output
      ? 'openapi'
      : app.kind === 'browser'
        ? 'check-only'
        : buildScript && typecheck && ['react', 'package'].includes(app.kind)
          ? 'script'
          : 'manual';
    byId.set(app.id, {
      id: app.id,
      root: app.root,
      kind: app.kind,
      inputRevision,
      dependencies: needs,
      reasons: [...selectedReasons].sort(),
      check: checks,
      build,
      ...(typecheck && { typecheck }),
      ...(build === 'script' && buildScript && { buildScript }),
      ...(output && { output }),
    });
  }

  const targets: WorkspaceBuildTarget[] = [];
  const visited = new Set<string>();
  function order(id: string) {
    const job = byId.get(id);
    if (visited.has(id) || !job) return;
    visited.add(id);
    for (const dependency of [...(direct.get(id) ?? [])].sort()) order(dependency);
    targets.push(job);
  }
  for (const id of [...byId.keys()].sort()) order(id);
  const environment = () =>
    digest(
      JSON.stringify(
        ['PATH', 'NODE_OPTIONS', 'NODE_ENV', 'CI', 'HOME', 'TZ', 'LANG'].map((k) => process.env[k]),
      ),
    );
  const executionEnvironment = environment();
  const plan = {
    version: 1 as const,
    planId: digest(
      JSON.stringify([
        fs.root,
        toolchain,
        source.revision,
        executionEnvironment,
        options.cache ?? 'off',
        sourceCache,
        graph?.revision,
        policyRevisions,
        changed,
        !!options.full,
        targets,
      ]),
    ),
    cache: options.cache ?? 'off',
    ...(sourceCache && { cacheSource: digest(sourceCache) }),
    mode: full ? ('full' as const) : ('affected' as const),
    fallback,
    complete:
      projects.length === registry.apps.length &&
      targets.every((target) => target.build !== 'manual'),
    withheldTargets: registry.apps.length - projects.length,
    changed: changed.filter(visible),
    withheld: (graph?.withheld ?? 0) + changed.filter((file) => !visible(file)).length,
    targets,
  };
  if ((await fs.readText(manifest, 256 * 1024)).source !== registryFile.source)
    throw new Error('Workspace registry changed while planning.');

  async function assertFresh(allowNewFilesIn: readonly string[] = []) {
    const [latest, ...policies] = await Promise.all([
      buildInputs(await SrijikaProjectFileSystem.open(fs.root)),
      disclosurePolicy(fs.root),
      ...registry.apps.map((app) => disclosurePolicy(join(fs.root, app.root))),
    ]);
    const sameInputs =
      latest.revision === source.revision ||
      (allowNewFilesIn.length > 0 &&
        [...source.hashes].every(([file, hash]) => latest.hashes.get(file) === hash) &&
        [...latest.hashes.keys()].every(
          (file) =>
            source.hashes.has(file) || allowNewFilesIn.some((root) => file.startsWith(root + '/')),
        ));
    if (
      !sameInputs ||
      executionEnvironment !== environment() ||
      policies.some((policy, index) => policy.revision !== policyRevisions[index])
    )
      throw new Error('Workspace inputs changed. Review a fresh build plan.');
  }

  return { fs, plan, toolchain, assertFresh };
}

export async function planWorkspaceBuild(root: string, options?: WorkspaceBuildPlanOptions) {
  return (await prepareWorkspaceBuild(root, options)).plan;
}
