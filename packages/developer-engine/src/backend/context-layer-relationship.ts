import { dirname, isAbsolute, relative, sep } from 'node:path';
import {
  classifySrijikaArchitecturePath,
  parseSrijikaProjectArchitectureConfig,
  type ResolvedSrijikaArchitectureConfig,
} from '@srijika/architecture-rules';
import { disclosurePolicy } from '../disclosure.js';
import { pathPolicies } from '../integration-checks.js';
import { parseMixedWorkspace } from '../mixed-workspace.js';
import { SrijikaProjectFileSystem as FS } from '../project-filesystem.js';
import { parseSrijikaWorkspaceManifest } from '../workspace.js';
import { manifest } from '../workspace-markers.js';
import { ContextRequestError } from './context-budget.js';
import type { readContextPath } from './context.js';
import type { BackendImpactGraph, ImpactNode } from './impact.js';
import { validateServiceWorkspace, type ServiceWorkspace } from './workspace.js';

type Path = Awaited<ReturnType<typeof readContextPath>>;
type Ownership =
  | { status: 'unknown'; conflict?: true }
  | {
      status: 'declared' | 'inferred';
      owner: string;
      app?: string;
      service?: string;
      scope?: string;
    };
const unknown = { status: 'unknown' } as const;
const conflict = { ...unknown, conflict: true } as const;

type Member = { id: string; root: string; owner?: string; kind?: string };

function members(source: string): { apps: readonly Member[]; service: boolean } {
  const data = JSON.parse(source) as { version?: number };
  if (data.version === 3) return { apps: parseMixedWorkspace(source).apps, service: false };
  if (data.version === 2) {
    const service = data as ServiceWorkspace;
    validateServiceWorkspace(service);
    // Version 2 declares app identities, not team ownership.
    return { apps: service.apps.map(({ id, root }) => ({ id, root })), service: true };
  }
  return { apps: parseSrijikaWorkspaceManifest(source).projects, service: false };
}

// The selected root can itself be a registered app. Check every enclosing registry
// so a closer declaration cannot silently replace an incompatible outer scope.
async function declaredScopes(fs: FS, permits: (text: string) => boolean) {
  const scopes = [];
  let remaining = 12;
  for (let directory = fs.root; ; directory = dirname(directory)) {
    const parent = directory === fs.root ? fs : await FS.open(directory);
    if (await parent.isRegularFile(manifest)) {
      const policy = await disclosurePolicy(directory);
      if (
        !remaining-- ||
        !policy.allowsPath(manifest) ||
        !permits(manifest) ||
        (await parent.inspectRegularFile(manifest)).nlink !== 1
      )
        return;
      const { apps, service } = members((await parent.readText(manifest, 256 * 1024)).source);
      for (const app of apps)
        scopes.push({
          ...app,
          directory,
          service,
          absolute: parent.resolve(app.root),
          visible:
            policy.allowsPath(app.root) &&
            policy.allowsText(app.id) &&
            policy.allowsText(app.owner ?? ''),
        });
    }
    if (directory === dirname(directory)) break;
  }
  return scopes;
}

function structuralScope(file: string, architecture?: ResolvedSrijikaArchitectureConfig) {
  const role = classifySrijikaArchitecturePath(file, architecture ? { architecture } : {});
  const suffix =
    role.relativeToPart || role.relativeToSlot || role.relativeToFeature || role.relativeToShared;
  if (suffix) {
    const folder = file.slice(0, -suffix.length - 1);
    const operation = role.kind === 'feature' && /^operations\/([^/]+)\//u.exec(suffix);
    return operation ? folder + '/operations/' + operation[1] : folder;
  }
  // Standalone backends can use shared modules without React's UI categories.
  return !architecture ? /^(src\/shared\/[^/]+)\//u.exec(file)?.[1] : undefined;
}

async function ownershipReader(fs: FS, permits: (text: string) => boolean) {
  const scopes = await declaredScopes(fs, permits).catch(() => undefined);
  const configs = new Map<string, ResolvedSrijikaArchitectureConfig | undefined>();
  return async (node: ImpactNode): Promise<Ownership> => {
    if (!scopes) return unknown;
    const file = node.location.file;
    const absolute = fs.resolve(file);
    const registrations = scopes.filter((app) => {
      const local = relative(app.absolute, absolute);
      return local && !isAbsolute(local) && local !== '..' && !local.startsWith('..' + sep);
    });
    if (registrations.some((a) => !a.visible || ![a.id, a.root, a.owner ?? ''].every(permits)))
      return unknown;
    const [member, outer] = registrations;
    if (
      registrations.length > 2 ||
      (outer &&
        !(member?.service && outer.kind === 'service' && outer.absolute === member.directory))
    )
      return conflict;
    const placement = !member && /^(?:apps|packages)\/([a-z][a-z0-9-]{0,63})\//u.exec(file);
    const app = member?.id ?? (placement ? placement[1] : undefined);
    if (app && node.app && app !== node.app) return conflict;
    const directory = member?.absolute ?? (placement ? fs.resolve(placement[0]) : fs.root);
    const scopeRoot = relative(fs.root, directory);
    if (isAbsolute(scopeRoot) || scopeRoot === '..' || scopeRoot.startsWith('..' + sep))
      return conflict;
    const local = relative(directory, absolute).split(sep).join('/');
    if (!configs.has(directory)) {
      const project = directory === fs.root ? fs : await FS.open(directory);
      const config = 'srijika.config.json';
      let architecture;
      if (await project.isRegularFile(config)) {
        if (
          !permits(config) ||
          !(await disclosurePolicy(directory)).allowsPath(config) ||
          (await project.inspectRegularFile(config)).nlink !== 1
        )
          return unknown;
        architecture = parseSrijikaProjectArchitectureConfig(
          (await project.readText(config, 65536)).source,
        );
      }
      configs.set(directory, architecture);
    }
    const scope = structuralScope(local, configs.get(directory));
    const team = outer?.owner ?? member?.owner;
    const owner = team ?? scope ?? app;
    if (!owner || !permits(owner) || (scope && !permits(scope))) return unknown;
    return {
      status: team ? 'declared' : 'inferred',
      owner,
      ...(app && { app }),
      ...(outer && { service: outer.id }),
      ...(team && scope && { scope }),
    };
  };
}

export async function layerRelationship(root: string, graph: BackendImpactGraph, path: Path) {
  const unavailable = new ContextRequestError(
    'Select an accessible item ID from the original context.',
  );
  try {
    if (
      graph.revision !== path.revision ||
      path.hops.length > 16 ||
      path.hops.at(-1)?.id !== path.target
    )
      throw unavailable;
    const fs = await FS.open(root);
    const rules = pathPolicies([fs]);
    const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
    const selected = [path.origin, ...path.hops.map((hop) => hop.id)].map((id) => {
      const node = nodes.get(id);
      if (!node) throw unavailable;
      return node;
    });
    const files = [...selected, ...path.hops].map((item) => item.location.file);
    if (
      files.some((file) => file.length > 1024 || file.split('/').length > 33) ||
      !(await rules.allowed(files)) ||
      selected.some(
        (node) =>
          ![node.id, node.label, node.app ?? '', node.resource ?? ''].every(rules.allowsText),
      ) ||
      path.hops.some((hop) => !rules.allowsText(hop.reason))
    )
      throw unavailable;
    const ownership = await ownershipReader(fs, rules.allowsText);
    const hops = [];
    for (const [i, { id, relation, reason, status }] of path.hops.entries()) {
      hops.push({
        id,
        direction: relation,
        reason,
        status,
        ownership: await ownership(selected[i + 1]!).catch(() => unknown),
      });
    }
    return { hops };
  } catch {
    // Policy and filesystem diagnostics may contain inaccessible names.
    throw unavailable;
  }
}
