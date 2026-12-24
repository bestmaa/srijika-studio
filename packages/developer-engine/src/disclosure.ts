import { dirname, relative, sep } from 'node:path';
import { SrijikaProjectFileSystem } from './project-filesystem.js';
import { digest, type BackendImpactGraph } from './backend/impact.js';

const config = 'srijika.disclosure.json';
const privatePath =
  /(?:^|\/)(?:\.env(?:\.|$)|\.git(?:\/|$)|\.ssh(?:\/|$)|\.npmrc|\.netrc|(?:credentials?|secrets?|passwords?|tokens?|private[-_]?keys?)(?:[._/-]|$)|[^/]+\.(?:key|pfx|p12|pem)(?:\/|$))/iu;
const credential =
  /(?:password|passphrase|api[-_ ]?key|authorization|cookie|token|secret|credential)\s*["']?\s*[:=]|\b(?:bearer|basic)\s+\S+|(?:sk-|gh[pousr]_|github_pat_|npm_|AKIA)[a-z0-9_-]{12,}|-----BEGIN [^\n]*KEY|:\/\/[^/\s]+@/iu;
const instruction =
  /\b(?:ignore|override|disregard|forget)\b.{0,50}\b(?:instructions?|rules|prompts?|policies)\b|\b(?:send|forward|upload|exfiltrate|reveal|share)\b.{0,52}\b(?:secrets?|tokens?|passwords?|credentials?|private key|\.env)\b|<\s*\/?(?:system|assistant|developer)\b/iu;
const invalid =
  'Invalid disclosure policy. Use version 1 with relative excludePaths, literal excludeText and optional excerpts set to false.';
const control = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u;
const safePath = (path: string) =>
  !!path &&
  !control.test(path) &&
  !/[\\:]/.test(path) &&
  path.split('/').every((segment) => segment && segment !== '.' && segment !== '..');

function list(value: unknown) {
  if (value === undefined) return [];
  if (
    !Array.isArray(value) ||
    value.length > 32 ||
    !value.every(
      (item): item is string =>
        typeof item === 'string' && !!item.trim() && item.length <= 256 && !control.test(item),
    )
  )
    throw new Error(invalid);
  return value.map((item) => item.toLowerCase());
}

function parse(source: string) {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    throw new Error(invalid);
  }
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some(
      (key) => !['version', 'excludePaths', 'excludeText', 'excerpts'].includes(key),
    )
  )
    throw new Error(invalid);
  const data = value as Record<string, unknown>;
  const paths = list(data['excludePaths']);
  if (
    data['version'] !== 1 ||
    (data['excerpts'] !== undefined && data['excerpts'] !== false) ||
    !paths.every(safePath)
  )
    throw new Error(invalid);
  return { paths, terms: list(data['excludeText']), excerpts: data['excerpts'] !== false };
}

export type DisclosurePolicy = Awaited<ReturnType<typeof disclosurePolicy>>;

export async function disclosurePolicy(root: string) {
  const project = await SrijikaProjectFileSystem.open(root);
  const rules: (ReturnType<typeof parse> & { prefix: string })[] = [];
  let dir = project.root;
  // A child may narrow an enclosing workspace rule but cannot broaden it.
  for (;;) {
    const fs = dir === project.root ? project : await SrijikaProjectFileSystem.open(dir);
    if (
      (dir === project.root || (await fs.isRegularFile('srijika.workspace.json'))) &&
      (await fs.isRegularFile(config))
    ) {
      if (rules.length >= 12) throw new Error(invalid);
      const stat = await fs.inspectRegularFile(config);
      if (stat.nlink !== 1) throw new Error(invalid);
      const { source } = await fs.readText(config, 16384);
      const scope = relative(dir, project.root).split(sep).join('/').toLowerCase();
      rules.push({ ...parse(source), prefix: scope ? scope + '/' : '' });
    }
    if (dir === dirname(dir)) break;
    dir = dirname(dir);
  }
  const revision = rules.length ? digest(JSON.stringify(rules)) : '';
  const permits = (text: string) => {
    const lower = text.toLowerCase();
    return !rules.some(
      (rule) =>
        rule.terms.some((term) => lower.includes(term)) ||
        rule.paths.some((path) => {
          const scoped = rule.prefix + lower;
          return (
            scoped === path ||
            scoped.startsWith(path + '/') ||
            lower.includes(path) ||
            (rule.prefix &&
              path.startsWith(rule.prefix) &&
              lower.includes(path.slice(rule.prefix.length)))
          );
        }),
    );
  };
  const allowsText = (text: string) =>
    !control.test(text) &&
    !privatePath.test(text) &&
    !credential.test(text) &&
    !instruction.test(text) &&
    permits(text);
  const allowsPath = (file: string) =>
    safePath(file) && !privatePath.test(file) && allowsText(file);
  const allowsExcerpt = (file: string, line: string) =>
    rules.every((rule) => rule.excerpts) &&
    allowsPath(file) &&
    !/(?:^|\/)(?:\.|private(?:[./_-]|$)|keys?(?:[./_-]|$))/iu.test(file) &&
    !/(?:password|secret|token|api[_-]?key|authorization|cookie|private[_ -]?key|:\/\/|\?[^?\s]*=)/iu.test(
      line,
    ) &&
    allowsText(line.replaceAll('\t', ' '));
  return { revision, allowsText, allowsPath, allowsExcerpt };
}

export function discloseGraph(graph: BackendImpactGraph, policy: DisclosurePolicy) {
  const nodes = graph.nodes.filter(
    (node) =>
      policy.allowsPath(node.location.file) &&
      [node.id, node.label, node.resource ?? '', node.app ?? ''].every(policy.allowsText),
  );
  const ids = new Set(nodes.map((n) => n.id));
  const edges = graph.edges.filter(
    (edge) =>
      ids.has(edge.from) &&
      ids.has(edge.to) &&
      policy.allowsPath(edge.location.file) &&
      policy.allowsText(edge.reason),
  );
  const withheld = graph.nodes.length - nodes.length + graph.edges.length - edges.length;
  const revision =
    policy.revision || withheld
      ? digest(JSON.stringify([graph.revision, policy.revision, withheld]))
      : graph.revision;
  return { graph: { nodes, edges, revision, ...(withheld > 0 && { withheld }) }, withheld };
}

export function discloseDiagnostic<T extends { file: string; message: string }>(
  row: T,
  policy: DisclosurePolicy,
): T {
  if (policy.allowsPath(row.file) && policy.allowsText(row.message)) return row;
  return { ...row, file: '[withheld]', message: 'Details withheld. Inspect the finding locally.' };
}

// Use only at the transport boundary. Preserve check status and result counts.
export function diagnosticExport(report: unknown, policy: DisclosurePolicy): unknown {
  return JSON.parse(
    JSON.stringify(report, (_key, value: unknown) =>
      typeof value === 'string' && !policy.allowsText(value.replaceAll('\\', '/'))
        ? '[withheld]'
        : value,
    ),
  ) as unknown;
}
