import { posix } from 'node:path';
import { planAffectedTests } from '../backend/affected-tests.js';
import { loadProjectImpact } from '../backend/context.js';
import { type BackendScope } from '../backend/selection.js';
import { serviceWorkspaceAt } from '../backend/workspace.js';
import { disclosurePolicy, type DisclosurePolicy } from '../disclosure.js';
import { parseMixedWorkspace, validateMixedWorkspace } from '../mixed-workspace.js';
import {
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  SrijikaProjectFileSystem as FS,
} from '../project-filesystem.js';
import { inspectSrijikaWorkspace } from '../workspace.js';
import { loadWorkspaceGraph } from '../workspace-graph.js';
import { manifest, workspaceMarkerKind } from '../workspace-markers.js';

export interface Unit {
  kind: 'react' | 'api' | 'browser' | 'package' | 'dashboard';
  prefix: string;
  fs: FS;
  policy: DisclosurePolicy;
  sources: string[];
  api?: Pick<BackendScope, 'target' | 'mode'>;
}
const script = /\.(?:[cm]?[jt]s|[jt]sx)$/iu;
const test =
  /(?:\.(?:test|spec)\.(?:[cm]?[jt]s|[jt]sx)$|_test\.go$|(?:^|\/)test_[^/]+\.py$|(?:^|\/)tests\/[^/]+\.rs$)/u;
export async function inventory(fs: FS) {
  const units: Unit[] = [];
  const tests = new Set<string>();
  let count = 0;
  async function add(prefix: string, kind: Unit['kind'], api?: Unit['api']) {
    const sub = prefix ? await FS.open(fs.resolve(prefix)) : fs;
    const policy = await disclosurePolicy(sub.root);
    const files = await sub.walkFiles([''], {
      maximumFiles: 4096,
      maximumEntries: 32768,
      maximumDepth: 32,
      ignoredDirectoryNames: SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
      allowIgnoredDirectorySymlinks: true,
      acceptFile: (name) => script.test(name) || test.test(name),
    });
    if ((count += files.length) > 16384) throw new Error('Source inventory limit reached.');
    const sources = files.map((file) => file.relativePath).sort();
    for (const file of sources)
      if (test.test(file) && policy.allowsPath(file)) tests.add(posix.join(prefix, file));
    units.push({ kind, prefix, fs: sub, policy, sources, ...(api ? { api } : {}) });
  }
  async function service(prefix: string) {
    const entry = await serviceWorkspaceAt(fs.resolve(prefix));
    if (!entry || entry.root !== fs.resolve(prefix)) throw new Error('Invalid service workspace.');
    for (const app of entry.workspace.apps) {
      const path = posix.join(prefix, app.root);
      if (app.kind === 'api')
        await add(path, 'api', entry.choice ?? { target: 'typescript', mode: 'managed' });
      else
        await add(
          path,
          (await fs.isRegularFile(path + '/srijika.config.json')) ? 'react' : 'dashboard',
        );
    }
  }
  const kind = await workspaceMarkerKind(fs);
  let mixed = false;
  if (kind === 'workspace') {
    const { source } = await fs.readText(manifest, 256 * 1024);
    const { version } = JSON.parse(source) as { version?: number };
    if (version === 3) {
      mixed = true;
      const registry = parseMixedWorkspace(source);
      await validateMixedWorkspace(fs, registry);
      for (const app of registry.apps) {
        if (app.kind === 'service') await service(app.root);
        else await add(app.root, app.kind);
      }
    } else if (version === 2) await service('');
    else {
      const workspace = await inspectSrijikaWorkspace(fs.root);
      for (const app of workspace.projects) await add(app.relativeRoot, 'react');
      for (const path of workspace.sharedPackages) await add(path, 'package');
    }
  } else if (kind) await add('', kind);
  if (!units.length) throw new Error('No supported project marker.');
  return { units, tests: [...tests].sort(), graph: kind !== 'workspace' || mixed, mixed };
}

export async function select(
  fs: FS,
  changed: string[] | undefined,
  all: Awaited<ReturnType<typeof inventory>>,
) {
  const full = (reason: string) => ({
    scope: 'full' as const,
    reason,
    tests: all.tests,
    units: all.units,
  });
  if (!changed?.length) return full('Full static verification requested.');
  const fallback = () =>
    full('Impact is uncertain. Checking every project and selecting all known tests.');
  if (!all.graph || !Array.isArray(changed) || changed.length > 64) return fallback();
  const policy = await disclosurePolicy(fs.root);
  if (
    !changed.every(
      (path) => typeof path === 'string' && policy.allowsPath(path) && script.test(path),
    )
  )
    return fallback();
  try {
    const graph = all.mixed
      ? await loadWorkspaceGraph(fs.root, { cache: 'off' })
      : (await loadProjectImpact(fs.root, undefined, { cache: 'off' })).graph;
    if ('requiresFullVerification' in graph && (graph.requiresFullVerification || graph.withheld))
      return fallback();
    const indexed = new Set(
      graph.nodes.filter((n) => n.kind === 'test').map((n) => n.location.file),
    );
    if (all.tests.some((file) => !indexed.has(file))) return fallback();
    const visited = new Set(changed);
    const plan = planAffectedTests(graph, changed, false, (node) =>
      visited.add(node.location.file),
    );
    if (plan.mode !== 'selected' || plan.warnings.length) return fallback();
    const tests = plan.tests.map((row) => row.file);
    if (!tests.every((file) => all.tests.includes(file))) return fallback();
    const units = new Set<Unit>();
    for (const path of visited) {
      const unit = all.units.find((row) => !row.prefix || path.startsWith(row.prefix + '/'));
      if (!unit || !unit.policy.allowsPath(unit.prefix ? path.slice(unit.prefix.length + 1) : path))
        return fallback();
      units.add(unit);
    }
    return {
      scope: 'affected' as const,
      reason: 'Checked affected projects and selected indexed dependent tests.',
      tests,
      units: [...units],
    };
  } catch {
    return fallback();
  }
}
