import { readBindingConfig, type BackendTarget } from './binding-plan.js';
import { randomUUID } from 'node:crypto';
import { open, rename, unlink } from 'node:fs/promises';
import { relative, join } from 'node:path';
import ts from 'typescript';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { compileBackend } from './compiler.js';
import { readTypeScriptOptions } from './typescript-analyzer.js';
import { digest, traceImpact } from './impact.js';
import { loadBackendImpact } from './workspace-impact.js';
import { objectMembers, resourceDeclaration } from './declaration.js';

const identifier = /^[a-z][a-z0-9_]{0,62}$/;
export const fieldFlags = ['filter', 'sort', 'writable', 'required', 'unique', 'private'] as const;
export interface BackendEdit {
  resource: string;
  operation?: string;
  policy?: string;
  field?: string;
  flag?: string;
  enabled: boolean;
}
export interface BackendChangePlan {
  revision: string;
  planId: string;
  file: string;
  line: number;
  before: string;
  after: string;
  change: BackendEdit;
  affectedTests: string[];
}
export async function queryBackend(
  root: string,
  id?: string,
  options: {
    target?: BackendTarget;
    direction?: 'upstream' | 'downstream';
    search?: string;
    revision?: string;
    limit?: number;
    offset?: number;
  } = {},
) {
  const { graph } = await loadBackendImpact(root, undefined, options.target);
  if (options.revision && options.revision !== graph.revision)
    throw new Error('Stale graph revision.');
  const limit = options.limit ?? 20,
    offset = options.offset ?? 0;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 50 ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  )
    throw new Error('Invalid page.');
  if (!id) {
    const term = (options.search ?? '').toLowerCase().slice(0, 160);
    const hits = graph.nodes.filter((n) =>
      (n.id + ' ' + n.label + ' ' + n.location.file).toLowerCase().includes(term),
    );
    return {
      revision: graph.revision,
      total: hits.length,
      nextOffset: offset + limit < hits.length ? offset + limit : null,
      nodes: hits.slice(offset, offset + limit),
    };
  }
  const result = traceImpact(graph, id, options.direction ?? 'downstream', { limit, offset });
  return {
    ...result,
    items: result.items.map((i) => ({ ...i, path: i.path.slice(0, 8), pathLength: i.path.length })),
    tests: result.items.filter((i) => i.node.kind === 'test').map((i) => i.node.id),
  };
}

function replaceProperty(obj: ts.ObjectLiteralExpression, key: string, value: string | undefined) {
  const prop = obj.properties.find(
    (p) =>
      ts.isPropertyAssignment(p) &&
      (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) &&
      p.name.text === key,
  );
  if (prop && ts.isPropertyAssignment(prop)) {
    if (value !== undefined)
      return { start: prop.initializer.getStart(), end: prop.initializer.end, text: value };
    const scanner = ts.createScanner(
      ts.ScriptTarget.Latest,
      true,
      ts.LanguageVariant.Standard,
      obj.getSourceFile().text,
      undefined,
      prop.end,
    );
    const comma = scanner.scan() === ts.SyntaxKind.CommaToken;
    return {
      start: prop.getStart(),
      end: comma ? scanner.getTextPos() : prop.end,
      text: comma ? obj.getSourceFile().text.slice(prop.end, scanner.getTokenPos()) : '',
    };
  }
  if (value === undefined) return { start: obj.getStart() + 1, end: obj.getStart() + 1, text: '' };
  return {
    start: obj.getStart() + 1,
    end: obj.getStart() + 1,
    text: JSON.stringify(key) + ': ' + value + (obj.properties.length ? ', ' : ''),
  };
}

interface EditScope {
  target: BackendTarget;
  apiRoot: string;
  standalone?: boolean;
}

async function editWorkspace(root: string, scope?: EditScope) {
  const entry = await loadBackendImpact(root, undefined, scope?.target, scope);
  if (scope && relative(scope.apiRoot, entry.apiRoot) !== '')
    throw new Error('The selected backend changed. Reopen the API before editing.');
  return entry;
}

async function prepare(root: string, change: BackendEdit, scope?: EditScope) {
  if (!identifier.test(change.resource) || typeof change.enabled !== 'boolean')
    throw new Error('Invalid resource edit.');
  const entry = await editWorkspace(root, scope),
    fs = await SrijikaProjectFileSystem.open(entry.apiRoot);
  const sources = new Map<string, ts.SourceFile>();
  const files = await fs.walkFiles(['src'], {
    maximumFiles: 2048,
    acceptFile: (n) => n.endsWith('.ts'),
  });
  for (const f of files) {
    const { source } = await fs.readText(f.relativePath, 256 * 1024);
    sources.set(
      f.relativePath,
      ts.createSourceFile(f.relativePath, source, ts.ScriptTarget.Latest, true),
    );
  }
  const resource = sources.get(
    'src/features/' + change.resource + '/' + change.resource + '.resource.ts',
  );
  if (!resource) throw new Error('Unknown resource.');
  const decl = resourceDeclaration(resource, sources),
    props = objectMembers(decl.root);
  let edits: ReturnType<typeof replaceProperty>, target: ts.Expression, focus: string;
  if (change.field) {
    if (
      !identifier.test(change.field) ||
      !fieldFlags.some((f) => f === change.flag) ||
      change.operation ||
      change.policy
    )
      throw new Error('Invalid field edit.');
    const field = objectMembers(props.get('fields')!, decl.imports).get(change.field);
    if (!field || !ts.isObjectLiteralExpression(field)) throw new Error('Unknown field.');
    target = field;
    focus = change.resource + '/field/' + change.field;
    edits = replaceProperty(field, change.flag!, String(change.enabled));
  } else {
    const op = change.operation;
    if (
      !op ||
      !/^[a-z][a-z0-9-]{0,62}$/.test(op) ||
      change.flag ||
      (change.enabled && (!change.policy || !/^[a-z][a-z0-9-]{0,62}$/.test(change.policy)))
    )
      throw new Error('Provide an operation and a named policy when enabling it.');
    const operations = props.get('operations');
    if (!operations || !ts.isObjectLiteralExpression(operations))
      throw new Error('Expected literal operations.');
    const existing = objectMembers(operations).get(op);
    target = operations;
    focus = existing ? change.resource + '/operation/' + op : change.resource;
    if (existing && change.enabled && ts.isObjectLiteralExpression(existing))
      edits = replaceProperty(existing, 'policy', JSON.stringify(change.policy));
    else
      edits = replaceProperty(
        operations,
        op,
        change.enabled ? '{policy: ' + JSON.stringify(change.policy) + '}' : undefined,
      );
  }
  const source = target.getSourceFile(),
    file = source.fileName;
  const before = source.text.slice(edits.start, edits.end),
    after = edits.text;
  if (before.length + after.length > 8192)
    throw new Error('Edit exceeds the supported preview size.');
  const proposed = source.text.slice(0, edits.start) + after + source.text.slice(edits.end);
  const compile = compileBackend(
    [...sources].map(([path, s]) => ({ path, source: path === file ? proposed : s.text })),
    await readTypeScriptOptions(fs),
    await readBindingConfig(fs, scope?.target),
  );
  if (!compile.model)
    throw new Error(
      compile.diagnostics.map((d) => d.file + ':' + d.line + ' ' + d.message).join('\n'),
    );
  const revision = entry.graph.revision;
  const planId = digest(JSON.stringify([revision, file, source.text, edits, change.resource]));
  const found = new Set<string>();
  let offset: number | null = 0;
  while (offset !== null && found.size < 100) {
    const page = traceImpact(entry.graph, focus, 'downstream', { limit: 100, offset });
    for (const i of page.items) if (i.node.kind === 'test') found.add(i.node.id);
    offset = page.nextOffset;
  }
  const meta: BackendChangePlan = {
    revision,
    planId,
    file: relative(entry.root, fs.resolve(file)).replaceAll('\\', '/'),
    line: source.getLineAndCharacterOfPosition(edits.start).line + 1,
    before,
    after,
    change,
    affectedTests: [...found].slice(0, 100),
  };
  return { fs, file, original: source.text, proposed, meta };
}

export async function planBackendEdit(root: string, change: BackendEdit, scope?: EditScope) {
  return (await prepare(root, change, scope)).meta;
}
export async function applyBackendEdit(
  root: string,
  change: BackendEdit,
  planId: string,
  scope?: EditScope,
) {
  if (!/^[0-9a-f]{64}$/.test(planId)) throw new Error('Provide the reviewed plan ID.');
  const entry = await editWorkspace(root, scope),
    lockPath = join(entry.apiRoot, '.srijika-backend-edit.lock');
  const lock = await open(lockPath, 'wx', 0o600);
  try {
    const p = await prepare(root, change, scope);
    if (p.meta.planId !== planId)
      throw new Error('Stale change plan. Review the current declaration.');
    if (p.proposed !== p.original) {
      const dest = p.fs.resolve(p.file),
        temp = dest + '.' + randomUUID() + '.tmp';
      const stat = await p.fs.inspectRegularFile(p.file);
      const handle = await open(temp, 'wx', stat.mode & 0o777);
      try {
        try {
          await handle.writeFile(p.proposed);
          await handle.sync();
        } finally {
          await handle.close();
        }
        if ((await p.fs.readText(p.file, 256 * 1024)).source !== p.original)
          throw new Error('Source changed before apply.');
        await rename(temp, dest);
      } finally {
        await unlink(temp).catch(() => undefined);
      }
    }
    return { file: p.meta.file, changed: p.proposed !== p.original, planId };
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}
