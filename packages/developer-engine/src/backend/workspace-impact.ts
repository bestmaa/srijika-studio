import ts from 'typescript';
import { readGateways, gatewayFile, externalDependencies } from './gateway-contract.js';
import { join } from 'node:path';
import {
  SrijikaProjectFileSystem,
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
} from '../project-filesystem.js';
import { inspectBackend } from './compiler.js';
import { location } from './declaration.js';
import {
  BackendImpactIndex,
  digest,
  sourceAt,
  type ImpactPart,
  type ImpactKind,
} from './impact.js';
import { readMigrations } from './migrations.js';
import type { BackendModel } from './model.js';
import { serviceWorkspaceAt, type ServiceApp } from './workspace.js';
import type { DatabaseSchema } from './postgres-plan.js';

function screenCalls(source: ts.SourceFile, app: string, part: ImpactPart, model: BackendModel) {
  const factories = new Set<string>(),
    clients = new Set<string>();
  for (const stmt of source.statements) {
    if (
      !ts.isImportDeclaration(stmt) ||
      !ts.isStringLiteral(stmt.moduleSpecifier) ||
      stmt.moduleSpecifier.text !== '@workspace/api-client'
    )
      continue;
    const bindings = stmt.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings))
      for (const e of bindings.elements)
        if ((e.propertyName ?? e.name).text === 'createClient') factories.add(e.name.text);
  }
  function visit(n: ts.Node) {
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.initializer &&
      ts.isCallExpression(n.initializer) &&
      ts.isIdentifier(n.initializer.expression) &&
      factories.has(n.initializer.expression.text)
    )
      clients.add(n.name.text);
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      ts.isPropertyAccessExpression(n.expression.expression)
    ) {
      const target = n.expression.expression,
        owner = target.expression;
      const resource = model.resources.find((r) => r.id === target.name.text);
      if (
        ts.isIdentifier(owner) &&
        clients.has(owner.text) &&
        resource &&
        Object.hasOwn(resource.operations, n.expression.name.text)
      ) {
        const loc = location(n.expression),
          id = 'screen/' + app + '/' + source.fileName;
        part.nodes.push({
          id,
          kind: 'screen',
          app,
          label: app + ' · ' + source.fileName,
          location: loc,
        });
        part.edges.push({
          from: id,
          to: resource.id + '/client/' + n.expression.name.text,
          reason: 'Calls typed client method',
          location: loc,
        });
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(source);
}

async function frontendImpact(
  fs: SrijikaProjectFileSystem,
  app: ServiceApp,
  model: BackendModel,
  part: ImpactPart,
  hashes: string[],
) {
  if (app.kind === 'admin') {
    const loc = sourceAt(app.root + '/app/[[...segments]]/page.jsx');
    for (const r of model.resources) {
      const id = 'screen/' + app.id + '/' + r.id;
      part.nodes.push({
        id,
        kind: 'screen',
        app: app.id,
        resource: r.id,
        label: app.id + ' · ' + r.id,
        location: loc,
      });
      for (const op of Object.keys(r.operations))
        part.edges.push({
          from: id,
          to: r.id + '/client/' + op,
          reason: 'Renders the permitted operation',
          location: loc,
        });
    }
  }
  const files = await fs.walkFiles([app.root], {
    maximumFiles: 4096,
    ignoredDirectoryNames: SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
    allowIgnoredDirectorySymlinks: true,
    acceptFile: (name) => /\.[cm]?[jt]sx?$/.test(name),
  });
  for (const file of files) {
    const { source } = await fs.readText(file.relativePath, 512 * 1024);
    hashes.push(file.relativePath + ':' + digest(source));
    screenCalls(
      ts.createSourceFile(file.relativePath, source, ts.ScriptTarget.Latest, true),
      app.id,
      part,
      model,
    );
  }
}

interface DeclaredItem {
  id: string;
  kind: 'test' | 'screen' | 'gateway' | 'external';
  file: string;
  line: number;
  label: string;
  app?: string;
}
interface DeclaredEdge {
  from: string;
  to: string;
  file: string;
  line: number;
  reason: string;
}
const allowedKinds = new Set<ImpactKind>(['test', 'screen', 'gateway', 'external']);
async function declaredImpact(fs: SrijikaProjectFileSystem, part: ImpactPart, hashes: string[]) {
  const file = 'srijika.connections.json';
  if (!(await fs.isRegularFile(file))) return;
  const body = (await fs.readText(file, 256 * 1024)).source;
  const conf = JSON.parse(body) as {
    version: number;
    nodes: DeclaredItem[];
    edges: DeclaredEdge[];
  };
  if (
    conf.version !== 1 ||
    !Array.isArray(conf.nodes) ||
    !Array.isArray(conf.edges) ||
    conf.nodes.length + conf.edges.length > 2048
  )
    throw new Error('Invalid connections manifest.');
  const sources = new Map<string, string>();
  async function where(path: string, line: number) {
    if (
      typeof path !== 'string' ||
      path.startsWith('/') ||
      path.includes('\\') ||
      path.split('/').some((s) => !s || s === '.' || s === '..') ||
      !Number.isSafeInteger(line) ||
      line < 1
    )
      throw new Error('Invalid connection source.');
    let source = sources.get(path);
    if (source === undefined) {
      source = (await fs.readText(path, 512 * 1024)).source;
      sources.set(path, source);
      hashes.push(path + ':' + digest(source));
    }
    if (line > source.split('\n').length) throw new Error('Connection line outside source.');
    return sourceAt(path, line);
  }
  hashes.push(file + ':' + digest(body));
  const ids = new Set<string>();
  for (const n of conf.nodes) {
    if (
      !allowedKinds.has(n.kind) ||
      typeof n.id !== 'string' ||
      !n.id.startsWith(n.kind + '/') ||
      !/^[a-z0-9_./-]+$/i.test(n.id) ||
      ids.has(n.id) ||
      typeof n.label !== 'string' ||
      !n.label ||
      n.label.length > 180
    )
      throw new Error('Invalid declared graph node.');
    ids.add(n.id);
    part.nodes.push({
      id: n.id,
      kind: n.kind,
      label: n.label,
      location: await where(n.file, n.line),
      ...(typeof n.app === 'string' && { app: n.app }),
    });
  }
  for (const e of conf.edges) {
    if (typeof e.reason !== 'string' || !e.reason || e.reason.length > 180)
      throw new Error('Invalid connection reason.');
    part.edges.push({
      from: e.from,
      to: e.to,
      reason: e.reason,
      location: await where(e.file, e.line),
    });
  }
}

export async function loadBackendImpact(start: string, index = new BackendImpactIndex()) {
  const ws = await serviceWorkspaceAt(start);
  const fs = await SrijikaProjectFileSystem.open(ws?.root ?? start);
  const api = ws?.workspace.apps.find((a) => a.kind === 'api');
  const prefix = api ? api.root + '/' : '';
  const root = api ? join(fs.root, api.root) : fs.root;
  const compiled = await inspectBackend(root);
  if (!compiled.model)
    throw new Error(
      compiled.diagnostics.map((d) => d.file + ':' + d.line + ' ' + d.message).join('\n'),
    );
  const model = compiled.model,
    part: ImpactPart = { nodes: [], edges: [] },
    hashes: string[] = [];
  for (const app of ws?.workspace.apps ?? [])
    if (app.kind !== 'api') await frontendImpact(fs, app, model, part, hashes);
  const apiFs = await SrijikaProjectFileSystem.open(root);
  for (const f of await apiFs.walkFiles(['src'], {
    maximumFiles: 2048,
    acceptFile: (n) => n.endsWith('.ts'),
  }))
    hashes.push(
      prefix +
        f.relativePath +
        ':' +
        digest((await apiFs.readText(f.relativePath, 256 * 1024)).source),
    );
  const gateways = await readGateways(root, model);
  if (gateways.size) hashes.push(digest((await apiFs.readText(gatewayFile, 256 * 1024)).source));
  for (const [name, g] of gateways) {
    const id = 'gateway/' + name,
      loc = sourceAt(prefix + gatewayFile);
    part.nodes.push({ id, kind: 'gateway', label: name, location: loc });
    for (const call of g.operations) {
      const [r, op] = call.split('.');
      part.edges.push({
        from: r + '/operation/' + op,
        to: id,
        reason: 'May call typed gateway',
        location: loc,
      });
    }
    const dependencies = g.manifest ? await externalDependencies(apiFs, g.manifest) : ['opaque'];
    const where = g.manifest ? sourceAt(prefix + g.manifest) : loc;
    for (const dependency of dependencies) {
      const ext = 'external/' + name + '/' + dependency;
      part.nodes.push({
        id: ext,
        kind: 'external',
        label: dependency === 'opaque' ? 'External implementation' : dependency,
        location: where,
      });
      part.edges.push({
        from: id,
        to: ext,
        reason: g.manifest ? 'Declared external dependency' : 'Opaque external implementation',
        location: where,
      });
    }
  }
  if (ws) hashes.push(JSON.stringify(ws.workspace));
  let previous: DatabaseSchema = {};
  for (const migration of await readMigrations(root)) {
    hashes.push(migration.checksum);
    const loc = sourceAt(prefix + 'migrations/srijika/' + migration.id + '/schema.json');
    const id = 'migration/' + migration.id;
    part.nodes.push({ id, kind: 'migration', label: migration.id, location: loc });
    for (const r of model.resources) {
      for (const f of Object.keys(r.fields)) {
        if (JSON.stringify(previous[r.id]?.[f]) !== JSON.stringify(migration.schema[r.id]?.[f]))
          part.edges.push({
            from: id,
            to: r.id + '/field/' + f,
            reason: 'Migration changed this column',
            location: loc,
          });
      }
    }
    previous = migration.schema;
  }
  await declaredImpact(fs, part, hashes);
  return {
    root: fs.root,
    apiRoot: root,
    graph: index.update(model, prefix, part, digest(hashes.sort().join('\n'))),
  };
}
