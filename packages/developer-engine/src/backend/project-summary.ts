import { discloseGraph, disclosurePolicy, type DisclosurePolicy } from '../disclosure.js';
import { Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { impactMarkdown, loadProjectImpact, ownerOf } from './context.js';
import { encode, hash, limit, manifestName } from './generation-model.js';
import { snapshot } from './generation-plan.js';
import { writeSummary } from './generation-write.js';
import type { BackendImpactGraph } from './impact.js';

const directory = '.srijika/summary';
const fingerprints = Type.Array(
  Type.Tuple([Type.String(), Type.String({ pattern: '^[a-f0-9]{64}$' })]),
);
const history = Type.Object({
  revision: Type.String(),
  previous: Type.Union([Type.String(), Type.Null()]),
  before: fingerprints,
  after: fingerprints,
  policy: Type.Optional(Type.String()),
});

async function changes(
  fs: SrijikaProjectFileSystem,
  graph: BackendImpactGraph,
  policy: DisclosurePolicy,
) {
  const path = directory + '/changes.json';
  let previous: string | null = null;
  let before = new Map<string, string>();
  if (await fs.isRegularFile(path)) {
    const parsed: unknown = JSON.parse((await fs.readText(path, 16 * limit)).source);
    if (!Value.Check(history, parsed)) throw new Error('Invalid previous project history.');
    const same = graph.revision === parsed.revision;
    if ((parsed.policy ?? '') === policy.revision) {
      previous = same ? parsed.previous : parsed.revision;
      before = new Map(
        (same ? parsed.before : parsed.after).filter(([id]) => policy.allowsText(id)),
      );
    }
  }
  const after = new Map<string, string>();
  const dependencies = new Map<string, string[]>();
  for (const { from, to, reason } of graph.edges) {
    const list = dependencies.get(from) ?? [];
    list.push(hash(JSON.stringify([to, reason])));
    dependencies.set(from, list);
  }
  for (const node of graph.nodes) {
    // Compare source content, including edits that leave imports and positions unchanged.
    const source =
      node.id.startsWith('file/') &&
      node.kind !== 'asset' &&
      (await fs.isRegularFile(node.location.file))
        ? hash((await fs.readText(node.location.file, 2 * limit)).source)
        : undefined;
    after.set(node.id, hash(JSON.stringify([node, dependencies.get(node.id), source])));
  }
  return {
    revision: graph.revision,
    ...(policy.revision && { policy: policy.revision }),
    previous,
    added: [...after.keys()].filter((k) => !before.has(k)),
    changed: [...after.keys()].filter((k) => before.has(k) && before.get(k) !== after.get(k)),
    removed: [...before.keys()].filter((k) => !after.has(k)),
    before: [...before],
    after: [...after],
  };
}

async function render(
  fs: SrijikaProjectFileSystem,
  graph: BackendImpactGraph,
  policy: DisclosurePolicy,
) {
  const { nodes, edges, revision } = graph;
  const files = new Map<string, string>();
  const json = (name: string, data: unknown) =>
    files.set(name + '.json', JSON.stringify(data) + '\n');
  const byOwner = new Map<string, string[]>();
  const tests = new Map<string, string[]>();
  const contracts = new Set([
    'resource',
    'field',
    'operation',
    'contract',
    'policy',
    'route',
    'grant',
    'gateway',
  ]);
  for (const n of nodes) {
    const key = ownerOf(n);
    const ids = byOwner.get(key) ?? [];
    ids.push(n.id);
    byOwner.set(key, ids);
    if (n.kind === 'test') tests.set(n.id, []);
  }
  for (const e of edges) tests.get(e.from)?.push(e.to);
  const delta = await changes(fs, graph, policy);
  json('changes', delta);
  json('graph', graph);
  json('ownership', { revision, owners: Object.fromEntries(byOwner) });
  json('features', { revision, features: [...byOwner.keys()].sort() });
  json('contracts', { revision, contracts: nodes.filter((n) => contracts.has(n.kind)) });
  json('test-map', { revision, directDependencies: Object.fromEntries(tests) });
  files.set('architecture.md', impactMarkdown(graph) + '\n');
  const summary = [
    '# Project summary',
    '',
    'Revision ' + revision,
    '',
    nodes.length +
      ' nodes, ' +
      edges.length +
      ' connections, ' +
      byOwner.size +
      ' owners and ' +
      tests.size +
      ' tests.',
    '',
    'Since the previous snapshot, ' +
      delta.added.length +
      ' added, ' +
      delta.changed.length +
      ' changed and ' +
      delta.removed.length +
      ' removed.',
    '',
    'Read features.json and ownership.json to find an owner. Inspect contracts.json and test-map.json before changing it.',
    'Use srijika context with one ID to follow indirect dependencies. Check ../decisions.md for local decisions.',
    '',
    ...(graph.withheld ? ['Some entries were withheld. Run the full suite.', ''] : []),
    '## Owners',
    '',
    ...[...byOwner.keys()]
      .sort()
      .slice(0, 40)
      .map((owner) => '- ' + owner.replace(/[^a-zA-Z0-9_./:-]/g, '_')),
    ...(byOwner.size > 40 ? ['', 'See features.json for the remaining owners.'] : []),
    '',
  ];
  files.set('project-summary.md', summary.join('\n'));
  if (
    [...files.values()].reduce((total, content) => total + Buffer.byteLength(content), 0) >
    16 * limit
  )
    throw new Error('Project summary exceeds 16 MiB. Select a smaller project.');
  const meta = {
    version: 1,
    generator: 'summary',
    target: 'project',
    revision,
    files: [...files].map(([path, text]) => ({ path, hash: hash(text), sources: [] })),
    locations: {},
  };
  files.set(manifestName, encode({ ...meta, checksum: hash(encode(meta)) }));
  return files;
}

export async function refreshProjectSummary(start: string, check = false) {
  const { root, graph: raw } = await loadProjectImpact(start);
  const policy = await disclosurePolicy(root);
  const { graph } = discloseGraph(raw, policy);
  const fs = await SrijikaProjectFileSystem.open(root);
  const entries = await fs.readDirectory('.srijika', { allowMissing: true, maximumEntries: 4096 });
  for (const suffix of ['pending', 'previous', 'lock']) {
    if (entries.some((e) => e.name === '.summary.' + suffix))
      throw new Error('Interrupted or active summary refresh. Inspect .srijika/.summary.' + suffix);
  }
  const { current, recorded } = await snapshot(fs, directory, 'summary');
  if (
    current.size !== recorded.size ||
    [...current].some(([key, value]) => recorded.get(key) !== value)
  )
    throw new Error(
      'Project summary conflict. Preserve local edits and move the summary folder before refreshing.',
    );
  const files = await render(fs, graph, policy);
  const stale =
    files.size !== current.size ||
    [...files].some(([name, text]) => current.get(name) !== hash(text));
  const verify = async () => {
    if (
      (await loadProjectImpact(root)).graph.revision !== raw.revision ||
      (await disclosurePolicy(root)).revision !== policy.revision
    )
      throw new Error('Project changed during refresh. Retry the summary command.');
    const next = await snapshot(fs, directory, 'summary');
    if (next.current.get(manifestName) !== current.get(manifestName))
      throw new Error('Concurrent summary refresh. Retry.');
  };
  if (stale && !check) await writeSummary(root, files, verify);
  else await verify();
  return {
    directory,
    revision: graph.revision,
    status: stale ? (check ? 'stale' : 'updated') : 'current',
  };
}
