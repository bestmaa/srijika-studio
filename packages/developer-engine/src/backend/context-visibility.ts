import { discloseGraph, disclosurePolicy, type DisclosurePolicy } from '../disclosure.js';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { digest, type BackendImpactGraph } from './impact.js';

type Rule = { prefix: string; policy: DisclosurePolicy };

// Resolve nested rules before choosing an origin. Ambiguity diagnostics,
// rankings, counts and page offsets must all describe the same visible graph.
export async function visibleContext(root: string, raw: BackendImpactGraph) {
  const policy = await disclosurePolicy(root);
  const { graph } = discloseGraph(raw, policy);
  const fs = await SrijikaProjectFileSystem.open(root);
  const byDirectory = new Map<string, Rule[]>();
  const revisions: string[] = [];
  const files = new Set([...graph.nodes, ...graph.edges].map((row) => row.location.file));
  const rules = new Map<string, Rule[]>();
  for (const file of files) {
    let prefix = '';
    let inherited: Rule[] = [];
    const parts = file.split('/');
    for (const part of parts.slice(0, -1)) {
      prefix += part + '/';
      let list = byDirectory.get(prefix);
      if (!list) {
        if (byDirectory.size >= 8192) throw new Error('Too many context directories.');
        list = inherited;
        if (await fs.isRegularFile(prefix + 'srijika.disclosure.json')) {
          if (revisions.length >= 512) throw new Error('Too many nested context policies.');
          const child = await disclosurePolicy(fs.resolve(prefix));
          list = [...inherited, { prefix, policy: child }];
          revisions.push(JSON.stringify([prefix, child.revision]));
        }
        byDirectory.set(prefix, list);
      }
      inherited = list;
    }
    if (inherited.length) rules.set(file, inherited);
  }
  if (!revisions.length) return { graph, policy, restricted: false };
  function permits(file: string, ...labels: string[]) {
    return (
      rules
        .get(file)
        ?.every(
          ({ prefix, policy: child }) =>
            child.allowsPath(file.slice(prefix.length)) && labels.every(child.allowsText),
        ) ?? true
    );
  }
  const nodes = graph.nodes.filter((node) =>
    permits(node.location.file, node.id, node.label, node.app ?? '', node.resource ?? ''),
  );
  const sources = new Map(nodes.map((node) => [node.id, node.location.file]));
  const edges = graph.edges.filter((edge) => {
    const from = sources.get(edge.from),
      to = sources.get(edge.to);
    return (
      from !== undefined &&
      to !== undefined &&
      permits(edge.location.file, edge.reason) &&
      permits(from, edge.reason) &&
      permits(to, edge.reason)
    );
  });
  const restricted = nodes.length !== graph.nodes.length || edges.length !== graph.edges.length;
  const rulesRevision = digest(JSON.stringify([policy.revision, revisions.sort()]));
  const revision = digest(JSON.stringify([graph.revision, rulesRevision]));
  const scoped: DisclosurePolicy = {
    ...policy,
    revision: rulesRevision,
    allowsExcerpt: (file, line) =>
      policy.allowsExcerpt(file, line) &&
      (rules
        .get(file)
        ?.every(({ prefix, policy: child }) =>
          child.allowsExcerpt(file.slice(prefix.length), line),
        ) ??
        true),
  };
  return { graph: { ...graph, nodes, edges, revision }, policy: scoped, restricted };
}
