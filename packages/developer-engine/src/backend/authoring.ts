import { nativeReader } from './declaration-readers.js';
import type { BackendTarget } from './binding-plan.js';
import { randomUUID } from 'node:crypto';
import { open, rename, unlink } from 'node:fs/promises';
import { relative, join } from 'node:path';
import ts from 'typescript';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { digest, traceImpact, type BackendImpactGraph } from './impact.js';
import { loadBackendImpact } from './workspace-impact.js';
import { objectMembers, resourceDeclaration, unwrap } from './declaration.js';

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
  target: BackendTarget;
  start: number;
  end: number;
  column: number;
  revision: string;
  planId: string;
  file: string;
  line: number;
  before: string;
  after: string;
  change: BackendEdit;
  affectedTests: string[];
}
interface ImpactOptions {
  testsOnly?: boolean;
  target?: BackendTarget;
  direction?: 'upstream' | 'downstream';
  search?: string;
  revision?: string;
  limit?: number;
  offset?: number;
}
export async function queryBackend(root: string, id?: string, options: ImpactOptions = {}) {
  const { graph } = await loadBackendImpact(root, undefined, options.target);
  return queryImpact(graph, id, options);
}

export function queryImpact(graph: BackendImpactGraph, id?: string, options: ImpactOptions = {}) {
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
  const result = traceImpact(graph, id, options.direction ?? 'downstream', {
    limit,
    offset,
    testsOnly: options.testsOnly ?? false,
  });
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
    if (value !== undefined) {
      const literal = unwrap(prop.initializer);
      const same = ts.isStringLiteral(literal) && JSON.stringify(literal.text) === value;
      return {
        start: literal.getStart(),
        end: literal.end,
        text: same ? literal.getText() : value,
      };
    }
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
  revision?: string;
  allowSource?: (value: string) => boolean;
}

async function editWorkspace(root: string, scope?: EditScope) {
  const entry = await loadBackendImpact(root, undefined, scope?.target, {
    cache: 'off',
    standalone: scope?.standalone ?? false,
  });
  if (entry.mode === 'architecture-only')
    throw new Error('Architecture-only projects are read-only.');
  if (scope?.revision !== undefined && scope.revision !== entry.graph.revision)
    throw new Error('Stale graph revision.');
  if (scope && relative(scope.apiRoot, entry.apiRoot) !== '')
    throw new Error('The selected backend changed. Reopen the API before editing.');
  return entry;
}

function reviewChange(change: BackendEdit): BackendEdit {
  const name = /^[a-z][a-z0-9-]{0,62}$/u;
  if (
    !change ||
    typeof change !== 'object' ||
    typeof change.resource !== 'string' ||
    !identifier.test(change.resource) ||
    typeof change.enabled !== 'boolean'
  )
    throw new Error('Invalid resource edit.');
  const { resource, enabled, field, flag, operation, policy } = change;
  const allowed = (...keys: string[]) =>
    Object.keys(change).every(
      (key) => key === 'resource' || key === 'enabled' || keys.includes(key),
    );
  if (
    typeof field === 'string' &&
    identifier.test(field) &&
    flag &&
    fieldFlags.some((value) => value === flag) &&
    allowed('field', 'flag')
  )
    return { resource, enabled, field, flag };
  if (typeof operation === 'string' && name.test(operation)) {
    if (!enabled && allowed('operation')) return { resource, enabled, operation };
    if (
      enabled &&
      typeof policy === 'string' &&
      name.test(policy) &&
      allowed('operation', 'policy')
    )
      return { resource, enabled, operation, policy };
  }
  throw new Error(
    'Choose a field flag or one operation. Only enabled operations require a named policy.',
  );
}

async function prepare(root: string, input: BackendEdit, scope?: EditScope) {
  const change = reviewChange(input);
  const entry = await editWorkspace(root, scope),
    fs = await SrijikaProjectFileSystem.open(entry.apiRoot);
  const feature = 'src/features/' + change.resource + '/';
  const sources = new Map<string, ts.SourceFile>();
  const boms = new Set<string>();
  async function read(path: string) {
    const { source, size } = await fs.readText(path, 256 * 1024);
    if (size !== Buffer.byteLength(source)) boms.add(path);
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    sources.set(path, file);
    return file;
  }
  const path = feature + change.resource + '.resource.ts';
  const owner = entry.graph.nodes.find((node) => node.id === change.resource);
  if (owner && nativeReader(owner.location.file))
    throw new Error(
      'Edit the native resource declaration manually and run backend ir --target ' +
        entry.target +
        '.',
    );
  if (!(await fs.isRegularFile(path))) throw new Error('Unknown resource.');
  const resource = await read(path);
  for (const group of await fs.walkFiles([feature + 'fields'], {
    maximumFiles: 2048,
    acceptFile: (name) => name.endsWith('.fields.ts'),
  }))
    await read(group.relativePath);
  const decl = resourceDeclaration(resource, sources),
    props = objectMembers(decl.root);
  let edits: ReturnType<typeof replaceProperty>, target: ts.Expression, focus: string;
  if (change.field) {
    const field = objectMembers(props.get('fields')!, decl.imports).get(change.field);
    if (!field || !ts.isObjectLiteralExpression(field)) throw new Error('Unknown field.');
    target = field;
    focus = change.resource + '/field/' + change.field;
    edits = replaceProperty(field, change.flag!, String(change.enabled));
  } else {
    const op = change.operation!;
    const operations = props.get('operations');
    if (!operations || !ts.isObjectLiteralExpression(operations))
      throw new Error('Expected literal operations.');
    const existing = objectMembers(operations).get(op);
    if (!existing && !change.enabled) throw new Error('Unknown operation.');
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
  if (scope?.allowSource && !scope.allowSource(file)) throw new Error('Cannot edit this source.');
  const before = source.text.slice(edits.start, edits.end),
    after = edits.text;
  if (before.includes('/*') || before.includes('//'))
    throw new Error('This edit would remove comments. Edit the declaration manually.');
  if ((await fs.inspectRegularFile(file)).nlink !== 1)
    throw new Error('Expected a single owner for the declaration.');
  if (before.length + after.length > 8192)
    throw new Error('Edit exceeds the supported preview size.');
  const proposed = source.text.slice(0, edits.start) + after + source.text.slice(edits.end);
  if (proposed !== source.text) {
    // A valid declaration can still leave dangling edges in the connections manifest.
    const preview = await loadBackendImpact(root, undefined, entry.target, {
      standalone: scope?.standalone ?? false,
      proposed: new Map([[file, proposed]]),
    });
    if (preview.apiRoot !== entry.apiRoot)
      throw new Error('The selected backend changed. Reopen the API before editing.');
  }
  const revision = entry.graph.revision;
  const bom = boms.has(file) ? '\uFEFF' : '';
  const planId = digest(
    JSON.stringify([entry.apiRoot, entry.target, revision, file, bom, source.text, edits, change]),
  );
  const tests = traceImpact(entry.graph, focus, 'downstream', { limit: 100, testsOnly: true });
  const affectedTests = tests.items
    .filter(
      ({ node }) =>
        !scope?.allowSource || [node.id, node.location.file, node.label].every(scope.allowSource),
    )
    .map(({ node }) => node.id);
  const { line, character } = source.getLineAndCharacterOfPosition(edits.start);
  const meta: BackendChangePlan = {
    target: entry.target,
    start: edits.start,
    end: edits.end,
    column: character + 1,
    revision,
    planId,
    file: relative(entry.root, fs.resolve(file)).replaceAll('\\', '/'),
    line: line + 1,
    before,
    after,
    change,
    affectedTests,
  };
  return { fs, file, original: source.text, proposed, bom, meta };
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
  if (typeof planId !== 'string' || !/^[0-9a-f]{64}$/.test(planId))
    throw new Error('Provide the reviewed plan ID.');
  const p = await prepare(root, change, scope);
  if (p.meta.planId !== planId)
    throw new Error('Stale change plan. Review the current declaration.');
  const lockPath = join(p.fs.root, '.srijika-backend-edit.lock');
  const lock = await open(lockPath, 'wx', 0o600);
  try {
    const entry = await editWorkspace(root, scope);
    if (entry.graph.revision !== p.meta.revision || relative(entry.apiRoot, p.fs.root) !== '')
      throw new Error('Stale change plan. Review the current declaration.');
    if (p.proposed !== p.original) {
      const dest = p.fs.resolve(p.file),
        temp = dest + '.' + randomUUID() + '.tmp';
      const stat = await p.fs.inspectRegularFile(p.file);
      const handle = await open(temp, 'wx', stat.mode & 0o777);
      try {
        try {
          await handle.writeFile(p.bom + p.proposed);
          await handle.sync();
        } finally {
          await handle.close();
        }
        const current = await p.fs.readText(p.file, 256 * 1024);
        if (
          current.source !== p.original ||
          current.size !== Buffer.byteLength(p.bom + p.original) ||
          (await p.fs.inspectRegularFile(p.file)).nlink !== 1
        )
          throw new Error('Source changed before apply.');
        await rename(temp, dest);
      } finally {
        await unlink(temp).catch(() => undefined);
      }
    }
    return { target: p.meta.target, file: p.meta.file, changed: p.proposed !== p.original, planId };
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}
