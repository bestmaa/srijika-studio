import { posix } from 'node:path';
import { parseSrijikaProjectArchitectureConfig } from '@srijika/architecture-rules';
import { disclosurePolicy } from '../../../../disclosure.js';
import { discoverWorkspaceApps } from '../../../../workspace-discovery.js';
import { loadWorkspaceGraph } from '../../../../workspace-graph.js';
import { SrijikaProjectFileSystem } from '../../../../project-filesystem.js';
import { loadProjectImpact } from '../../../context.js';
import { inspectGraph } from '../../../selection.js';
import { validSegment } from '../manifest.js';

const privateName =
  /(?:^|[./_-])(?:data|records?|local|dumps?|backups?|seeds?|providers?|credentials?|secrets?|tokens?|passwords?|private[-_]?keys?|api[-_]?keys?)(?:[./_-]|$)/iu;

export function portable(path: string) {
  return path.length <= 512 && path.split('/').every(validSegment) && !privateName.test(path);
}

export async function featureOwner(root: string, feature: string) {
  if (!portable(feature)) throw new Error('Invalid feature path.');
  const fs = await SrijikaProjectFileSystem.open(root);
  const registry = await discoverWorkspaceApps(fs.root);
  if (registry.source === 'scan' || registry.source === 'workspace')
    throw new Error('Select a marked project or service or mixed workspace.');
  const applications = registry.apps.flatMap((app) =>
    app.members
      ? app.members.map((member) => ({ ...member, root: app.root + '/' + member.root }))
      : [app],
  );
  const app = applications.find(({ root }) => root === '.' || feature.startsWith(root + '/'));
  if (!app) throw new Error('Unknown application.');
  const prefix = app.root === '.' ? '' : app.root + '/';
  const config = prefix + 'srijika.config.json';
  const architecture = (await fs.isRegularFile(config))
    ? parseSrijikaProjectArchitectureConfig((await fs.readText(config, 65536)).source)
    : undefined;
  const base =
    architecture?.featuresRoot ?? (app.kind === 'browser' ? 'public/src/features' : 'src/features');
  if (posix.dirname(feature) !== prefix + base) throw new Error('Expected a feature root.');
  const policy = await disclosurePolicy(fs.resolve(app.root));
  const allowsPath = (path: string) =>
    path.startsWith(prefix) && portable(path) && policy.allowsPath(path.slice(prefix.length));
  if (!allowsPath(feature) || !policy.allowsText(app.id)) throw new Error('Unavailable feature.');
  const host = registry.apps.find(
    (entry) => entry.kind === 'service' && feature.startsWith(entry.root + '/'),
  );
  return { fs, registry, app, prefix, policy, allowsPath, host: host?.root };
}

export async function featureScope(root: string, feature: string) {
  const { fs, registry, app, prefix, policy, allowsPath } = await featureOwner(root, feature);
  await fs.inspectDirectory(feature);
  const load = async () => {
    if (registry.source === 'mixed') return loadWorkspaceGraph(fs.root, { cache: 'off' });
    if (registry.source === 'service' || app.kind === 'api') {
      const { graph, filtered } = await inspectGraph(fs.root);
      return { ...graph, withheld: Number(filtered) };
    }
    return (await loadProjectImpact(fs.root, undefined, { cache: 'off' })).graph;
  };
  return { fs, prefix, policy, allowsPath, graph: await load() };
}

export type FeatureScope = Awaited<ReturnType<typeof featureScope>>;
