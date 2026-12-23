import { posix } from 'node:path';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { bindingReport } from './binding-plan.js';
import type { GatewayContract } from './gateway-contract.js';
import { digest, sourceAt, type ImpactEdge, type ImpactNode, type ImpactPart } from './impact.js';
import { pythonFacts, type PythonFacts } from './impact-python-facts.js';
import { readBackendRules } from './rules.js';
import { pythonConnections } from './impact-python-links.js';
import type { BackendDiagnostic, BackendModel, SourceLocation } from './model.js';
import { pythonResolver } from './python-resolver.js';
import { pythonEdges, pythonSources } from './python-workspace.js';

export interface Unit extends PythonFacts {
  id: string;
  symbols: Map<string, string>;
  imported: Map<string, string>;
}
export interface PythonGraph {
  node(node: ImpactNode): void;
  edge(
    from: string,
    to: string,
    reason: string,
    loc: SourceLocation,
    provenance?: ImpactEdge['provenance'],
  ): void;
  uncertain(from: string, reason: string, loc: SourceLocation): void;
}

export async function pythonImpact(
  fs: SrijikaProjectFileSystem,
  prefix: string,
  part: ImpactPart,
  hashes: string[],
  model?: BackendModel,
  gateways: ReadonlyMap<string, GatewayContract> = new Map(),
) {
  const inputs = (file: string, text: string) => hashes.push(prefix + file + ':' + digest(text));
  await readBackendRules(fs, inputs);
  const [files, manual] = await Promise.all([pythonSources(fs, !!model), pythonEdges(fs, inputs)]);
  const declared = new Set(part.nodes.filter((n) => n.kind === 'contract').map((n) => n.id));
  const units = new Map<string, Unit>();
  let facts = 0,
    size = 0;
  function charge() {
    if (++facts > 65536) throw new Error('Too many Python graph references.');
  }
  const graph: PythonGraph = {
    node(item) {
      if (++size > 131072) throw new Error('Python graph exceeds the source budget.');
      part.nodes.push({
        ...item,
        location: { ...item.location, file: prefix + item.location.file },
        ...(prefix && { app: 'api' }),
      });
    },
    edge(from, to, reason, where, provenance = 'observed') {
      if (++size > 131072) throw new Error('Python graph exceeds the source budget.');
      if (from !== to)
        part.edges.push({
          from,
          to,
          reason,
          provenance,
          location: { ...where, file: prefix + where.file },
        });
    },
    uncertain(from, reason, location) {
      const id = 'uncertain/' + from + '/' + location.start;
      graph.node({ id, kind: 'uncertain', label: reason, location });
      graph.edge(from, id, reason, location);
    },
  };
  for (const file of files) {
    const { path, source } = file;
    const declaration = 'file/' + prefix + path;
    const isContract = declared.has(declaration);
    const id = isContract ? declaration : 'file/source/' + digest(path).slice(0, 24);
    const info = pythonFacts(file, charge);
    const unit: Unit = { ...info, id, symbols: new Map(), imported: new Map() };
    units.set(path, unit);
    inputs(path, source);
    if (!isContract) {
      const test = /(?:^|\/)(?:tests?\/|test_[^/]+\.py$)|_test\.py$/u.test(path);
      graph.node({
        id,
        kind: test ? 'test' : /(?:^|\/)shared\//u.test(path) ? 'shared' : 'logic',
        label: posix.basename(path),
        location: { ...sourceAt(path), start: 0, end: source.length },
      });
    }
    const issue = info.syntax.diagnostics[0];
    if (issue) {
      graph.uncertain(id, 'Check Python syntax', issue);
      continue;
    }
    const names = new Set<string>();
    for (const { name, test, location } of info.definitions) {
      if (names.has(name)) {
        unit.symbols.delete(name);
        graph.uncertain(id, 'Ambiguous Python symbol', location);
        continue;
      }
      names.add(name);
      const key = (test ? 'test/' : 'symbol/') + id + '/' + digest(name).slice(0, 24);
      unit.symbols.set(name, key);
      graph.node({ id: key, kind: test ? 'test' : 'logic', label: name, location });
      graph.edge(
        key,
        id,
        test ? 'Python test in this source' : 'Python symbol in this source',
        location,
      );
    }
  }
  const diagnostics: BackendDiagnostic[] = [];
  const resolve = pythonResolver(
    new Map([...units].map(([name, u]) => [name, u.syntax])),
    manual,
    diagnostics,
  );
  for (const [path, unit] of units) {
    const { id, syntax } = unit;
    if (syntax.diagnostics.length) continue;
    for (const ref of syntax.refs) {
      charge();
      for (const { target, location, typeOnly } of resolve(path, ref)) {
        const explicit = ref.specifier === null;
        if (target.kind === 'external') {
          if (ref.specifier && ref.binding) {
            const imported = ref.specifier + (ref.member ? '.' + ref.member : '');
            if (imported.startsWith('srijika_service')) unit.imported.set(ref.binding, imported);
          }
          continue;
        }
        if (target.kind !== 'local') {
          graph.uncertain(
            id,
            target.kind === 'ambiguous'
              ? 'Ambiguous Python import'
              : explicit
                ? 'Unresolved dynamic Python import'
                : 'Unresolved Python import',
            location,
          );
          continue;
        }
        const other = units.get(target.path)!;
        graph.edge(
          id,
          other.id,
          explicit
            ? 'Reviewed Python dependency'
            : typeOnly
              ? 'Imports Python type'
              : 'Imports Python module',
          location,
          explicit ? 'reviewed' : 'observed',
        );
        const member = ref.member && other.symbols.get(ref.member);
        if (member && ref.memberLocation)
          graph.edge(id, member, 'Imports Python symbol', ref.memberLocation);
        if (ref.binding && !member) {
          for (const [name, where] of syntax.members.get(ref.binding) ?? []) {
            charge();
            const attribute = other.symbols.get(name);
            if (attribute) graph.edge(id, attribute, 'References imported Python symbol', where);
          }
        }
      }
    }
  }
  if (manual.stale().length)
    throw new Error('Review stale Python dependencies in srijika.python.json.');
  pythonConnections(
    graph,
    units,
    model ? bindingReport(model) : undefined,
    model?.resources ?? [],
    gateways,
  );
}
