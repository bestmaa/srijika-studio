import { collectImportReferences } from '@srijika/architecture-rules';
import ts from 'typescript';
import { disclosurePolicy, type DisclosurePolicy } from '../disclosure.js';
import { sameFileIdentity, SrijikaProjectFileSystem } from '../project-filesystem.js';
import { sourceProperties } from './context-ranking.js';
import type { readContextPath } from './context.js';
import { digest, type BackendImpactGraph, type ImpactNode } from './impact.js';

type Path = Awaited<ReturnType<typeof readContextPath>>;
type Hop = Path['hops'][number];
const unavailable = { status: 'unavailable' } as const;
type Evidence =
  | typeof unavailable
  | {
      status: 'source' | 'inferred';
      file: string;
      line: number;
      column: number;
      start: number;
      end: number;
      unit: 'utf16';
      excerpt?: string;
      truncated?: true;
      withheld?: true;
    };

// Resolve each child's rules against its own relative paths, including when
// the source of an edge and the file it names have different owners.
async function permissions(fs: SrijikaProjectFileSystem) {
  const parent = await disclosurePolicy(fs.root);
  const children = new Map<string, DisclosurePolicy | undefined>();
  return async (node: ImpactNode) => {
    const { file } = node.location;
    if (!parent.allowsPath(file) || file.length > 1024) return;
    const rules = [{ policy: parent, local: file }];
    const parts = file.split('/');
    if (parts.length > 33) return;
    let prefix = '';
    for (const part of parts.slice(0, -1)) {
      prefix += part + '/';
      if (!children.has(prefix)) {
        const configured = await fs.isRegularFile(prefix + 'srijika.disclosure.json');
        children.set(prefix, configured ? await disclosurePolicy(fs.resolve(prefix)) : undefined);
      }
      const child = children.get(prefix);
      if (child) rules.push({ policy: child, local: file.slice(prefix.length) });
    }
    if (
      rules.every(
        ({ policy, local }) =>
          policy.allowsPath(local) &&
          policy.allowsText(file) &&
          [node.id, node.label, node.app ?? '', node.resource ?? ''].every(policy.allowsText),
      )
    )
      return rules;
  };
}

function splitPair(source: string, offset: number) {
  return (
    /[\udc00-\udfff]/u.test(source.charAt(offset)) ||
    (source[offset] === '\n' && source[offset - 1] === '\r')
  );
}

const newline = /\r\n|[\r\n\u2028\u2029]/u;
const sensitive = /(?:passphrase|passwd|credential|[a-z0-9+/_=-]{40,})/iu;

const script = /\.[mc]?[jt]sx?$/iu;

// A bare call can occupy the entire file. Keep its offsets only when the
// parser confirms that exact range, so file-level fallbacks stay unavailable.
function exactCall(file: string, source: string) {
  if (!script.test(file)) return false;
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const statement = tree.statements[0];
  return (
    statement &&
    ts.isExpressionStatement(statement) &&
    ts.isCallExpression(statement.expression) &&
    statement.expression.getStart(tree) === 0 &&
    statement.expression.end === source.length
  );
}

// Even a verified span can contain a request body. Only share tokens whose
// syntax and role can be checked in the current file.
function shareable(file: string, source: string, start: number, end: number) {
  if (!script.test(file)) return false;
  const text = source.slice(start, end);
  const local = /^(['"])\.\.?\/[\p{L}\p{M}\p{N}\p{Extended_Pictographic}._/-]+\1$/u.test(text);
  if (!local && !/^[$_\p{ID_Start}][$\p{ID_Continue}]*$/u.test(text)) return false;
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const exact = (node: ts.Node) => node.end === end && node.getStart(tree) === start;
  if (local) return collectImportReferences(tree).some(({ node }) => exact(node));

  function declaration(node: ts.Node): boolean | undefined {
    if (node.pos > start || node.end < end) return;
    if (ts.isIdentifier(node) && exact(node)) {
      const parent = node.parent;
      return (
        (ts.isFunctionDeclaration(parent) ||
          ts.isClassDeclaration(parent) ||
          ts.isVariableDeclaration(parent) ||
          ts.isTypeAliasDeclaration(parent) ||
          ts.isInterfaceDeclaration(parent)) &&
        parent.name === node
      );
    }
    return ts.forEachChild(node, declaration);
  }
  return !!ts.forEachChild(tree, declaration);
}

function span(
  hop: Hop,
  source: string,
  rules: { policy: DisclosurePolicy; local: string }[],
): Evidence {
  const { file, line, column, start, end } = hop.location;
  if (
    start === undefined ||
    end === undefined ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end <= start ||
    end > source.length ||
    (start === 0 && end === source.length && !exactCall(file, source)) ||
    splitPair(source, start) ||
    splitPair(source, end)
  )
    return unavailable;
  const prefix = source.slice(0, start).split(newline);
  if (prefix.length !== line || prefix.at(-1)!.length + 1 !== column) return unavailable;
  const verified = {
    status: hop.status === 'inferred' ? ('inferred' as const) : ('source' as const),
    file,
    line,
    column,
    start,
    end,
    unit: 'utf16' as const,
  };
  // Check every complete line touched by the span, including text beyond
  // the excerpt limit. Never display a fragment of a redacted line.
  const last = source.slice(end).search(newline);
  const context = source.slice(start - column + 1, last < 0 ? source.length : end + last);
  if (context.length > 4096) return { ...verified, withheld: true };
  const lines = context.split(newline);
  if (
    !shareable(file, source, start, end) ||
    lines.some(
      (text) =>
        sensitive.test(text) ||
        !rules.every(({ policy, local }) => policy.allowsExcerpt(local, text)),
    )
  )
    return { ...verified, withheld: true };
  let stop = Math.min(start + 120, end);
  if (splitPair(source, stop)) stop--;
  return {
    ...verified,
    excerpt: source.slice(start, stop),
    ...(stop < end && { truncated: true }),
  };
}

export async function layerEvidence(
  root: string,
  graph: BackendImpactGraph,
  path: Path,
): Promise<{ evidence: Evidence[] }> {
  const hidden = () => ({ evidence: path.hops.slice(0, 16).map(() => unavailable) });
  if (
    graph.revision !== path.revision ||
    path.hops.length > 16 ||
    path.hops.at(-1)?.id !== path.target
  )
    return hidden();
  try {
    const fs = await SrijikaProjectFileSystem.open(root);
    const allow = await permissions(fs);
    const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
    async function read(hop: Hop, previous: string): Promise<Evidence> {
      const { file, start, end, line, column } = hop.location;
      const owner = nodes.get('file/' + file);
      const before = nodes.get(previous);
      const after = nodes.get(hop.id);
      const record = owner && sourceProperties(owner);
      if (
        !before ||
        !after ||
        !owner ||
        !record ||
        record.root !== fs.root ||
        record.file !== file ||
        owner.location.file !== file
      )
        return unavailable;
      const [from, to] = hop.relation === 'caller' ? [after, before] : [before, after];
      if (
        !graph.edges.some(
          (edge) =>
            edge.from === from.id &&
            edge.to === to.id &&
            edge.location.file === file &&
            edge.location.start === start &&
            edge.location.end === end &&
            edge.location.line === line &&
            edge.location.column === column,
        )
      )
        return unavailable;
      const rules = await allow(owner);
      if (!rules) return unavailable;
      for (const endpoint of [before, after]) {
        if (endpoint === owner) continue;
        const other = await allow(endpoint);
        if (!other) return unavailable;
        for (const { policy } of other)
          if (!rules.some((rule) => rule.policy === policy)) rules.push({ policy, local: file });
      }
      const stat = await fs.inspectRegularFile(file);
      if (stat.nlink !== 1) return unavailable;
      const { source } = await fs.readText(file, 512 * 1024);
      const current = await fs.inspectRegularFile(file);
      if (current.nlink !== 1 || !sameFileIdentity(stat, current) || digest(source) !== record.hash)
        return unavailable;
      return span(hop, source, rules);
    }
    const evidence: Evidence[] = [];
    for (const [index, hop] of path.hops.entries()) {
      const previous = path.hops[index - 1]?.id ?? path.origin;
      evidence.push(await read(hop, previous).catch(() => unavailable));
    }
    return { evidence };
  } catch {
    // Policy and filesystem errors can contain restricted paths.
    return hidden();
  }
}
