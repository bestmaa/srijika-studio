import { workspaceEvidencePolicy } from './workspace-disclosure.js';
import { SrijikaProjectFileSystem } from './project-filesystem.js';
import { symbolItems, type SymbolItem } from './workspace-symbol-index.js';
import { symbolProgram } from './workspace-symbol-program.js';
export type { SymbolItem } from './workspace-symbol-index.js';

export interface WorkspaceSymbolQuery {
  revision?: string | undefined;
  offset?: number | undefined;
  limit?: number | undefined;
  bytes?: number | undefined;
  evidence?: boolean | undefined;
}

const capabilities = {
  typescript: 'declarations-and-references',
  javascript: 'inferred-references',
  other: 'file-only',
} as const;

function allowsExcerpt(file: string, text: string) {
  return (
    !/(?:^|\/)(?:\.|private|credentials?|secrets?|keys?)(?:[./_-]|$)/iu.test(file) &&
    !/(?:password|secret|token|api[_-]?key|authorization|cookie|private[_ -]?key|(?:bearer|basic)\s+\S+|:\/\/|\?[^?\s]*=|ignore\s+(?:previous|prior)\s+instructions|[A-Za-z0-9+/=_-]{40,})/iu.test(
      text,
    )
  );
}

export async function readWorkspaceSymbols(
  root: string,
  selector: string,
  options: WorkspaceSymbolQuery = {},
) {
  const { offset = 0, limit = 30, bytes = 8192, evidence = false, revision } = options;
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    !Number.isSafeInteger(bytes) ||
    bytes < 1024 ||
    bytes > 65536
  )
    throw new Error('Use a nonnegative offset, 1–100 matches and 1024–65536 bytes.');
  if (offset && !revision) throw new Error('Repeat the first page for a symbol revision.');
  const snapshot = await symbolProgram(root, revision);
  const policy = await workspaceEvidencePolicy(root, snapshot.graph);
  if (!policy.allowsText(selector)) throw new Error('Symbol withheld by the disclosure policy.');
  const matches = symbolItems(snapshot, selector);
  if (matches.some((item) => !policy.allowsText(JSON.stringify(item))))
    throw new Error('Symbol evidence withheld by the disclosure policy.');
  if (matches.some((m) => m.certainty === 'inferred'))
    snapshot.warnings.add('javascript-inference');
  if (offset > matches.length) throw new Error('Offset exceeds symbol matches.');
  const page = {
    version: 1 as const,
    revision: snapshot.graph.revision,
    selector,
    capabilities,
    requiresFullVerification: snapshot.warnings.size > 0,
    warnings: [...snapshot.warnings].sort(),
    total: matches.length,
    offset,
    nextOffset: null as number | null,
    items: [] as SymbolItem[],
  };
  const fits = () => Buffer.byteLength(JSON.stringify(page)) <= bytes;
  // Reserve the page for ranked locations before spending bytes on source.
  for (const item of matches.slice(offset, offset + limit)) {
    const next = offset + page.items.length + 1;
    page.nextOffset = next < matches.length ? next : null;
    if (evidence) item.withheld = 'budget';
    page.items.push(item);
    if (!fits()) {
      page.items.pop();
      page.nextOffset = next - 1;
      break;
    }
  }
  if (!fits() || (!page.items.length && offset < matches.length))
    throw new Error('Increase --bytes to fit the next symbol location.');
  if (evidence) {
    const fs = await SrijikaProjectFileSystem.open(root);
    const allowed = new Map<string, boolean>();
    for (const item of page.items) {
      const { file, start, end } = item.location;
      const { node, text: source } = snapshot.files.get('/' + file)!;
      if (!allowed.has(file))
        allowed.set(
          file,
          allowsExcerpt(file, source) &&
            (await fs.inspectRegularFile(file)).nlink === 1 &&
            policy.allowsExcerpt(node.app, file, source),
        );
      if (!allowed.get(file)) {
        item.withheld = 'policy';
        continue;
      }
      delete item.withheld;
      item.excerpt = source.slice(start, end);
      if (!fits()) {
        delete item.excerpt;
        item.withheld = 'budget';
      }
    }
  }
  return page;
}
