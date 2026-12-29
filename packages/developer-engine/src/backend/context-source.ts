import { readBatches } from '../source-batches.js';
import type { SrijikaSafeTextFile } from '../project-filesystem.js';
import { propertyUse, propertySpan, recordProperties } from './context-ranking.js';
import { typeScriptResolver } from './typescript-resolution.js';
import { nativeReader } from './declaration-readers.js';
import { routeId } from './impact-bindings.js';
import { posix } from 'node:path';
import ts from 'typescript';
import { requestAnalyzer, pathShape, verbs } from './context-requests.js';
import { collectImportReferences } from '@srijika/architecture-rules';
import {
  type SrijikaProjectFileSystem,
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
} from '../project-filesystem.js';
import { location } from './declaration.js';
import {
  digest,
  sourceAt,
  type ImpactLocation,
  type ImpactPart,
  type ImpactKind,
} from './impact.js';
import type { BackendModel } from './model.js';
import type { ServiceApp } from './workspace.js';

import type { SourcePart, SourceRoute as Route } from './incremental-graph.js';
import type { PropertySpan } from './impact-cache-storage.js';
import type { ImpactCache, SourceLink as Link, SourceSummary as Summary } from './impact-cache.js';

const script = /\.[cm]?[jt]sx?$/i;
const staticModule = '@hono/node-server/serve-static';
const staticPathShape = /^\/(?:[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\/)+\*$/;
const symbolAt = (n: ts.Node) => {
  return location(n);
};

export function sourceKind(file: string): ImpactKind {
  if (/(?:^|\/)(?:test|tests|__tests__|e2e)\/|\.(?:spec|test)\./.test(file)) return 'test';
  if (/(?:^|\/)shared\//.test(file)) return 'shared';
  if (/(?:^|\/)use[A-Z]|\/hooks\//.test(file)) return 'hook';
  if (/\.[jt]sx$/.test(file)) return 'component';
  if (/\.resource\.ts$|(?:^|\/)contracts?\//.test(file)) return 'contract';
  return 'logic';
}

function staticHandlers(source: ts.SourceFile, imports: Map<string, ts.Identifier>) {
  const names = new Set(imports.keys());
  if (!names.size) return names;
  function visit(n: ts.Node) {
    // Conservatively drop an import name if another declaration might shadow it.
    if (
      ts.isIdentifier(n) &&
      n !== imports.get(n.text) &&
      'name' in n.parent &&
      n.parent.name === n
    )
      names.delete(n.text);
    ts.forEachChild(n, visit);
  }
  visit(source);
  return names;
}

function staticAssetHandler(handler: ts.Expression, imports: ReadonlySet<string>) {
  if (
    !ts.isCallExpression(handler) ||
    !ts.isIdentifier(handler.expression) ||
    !imports.has(handler.expression.text) ||
    handler.arguments.length !== 1
  )
    return false;
  const [options] = handler.arguments;
  if (!options || !ts.isObjectLiteralExpression(options) || options.properties.length !== 1)
    return false;
  const [root] = options.properties;
  return (
    !!root &&
    (ts.isShorthandPropertyAssignment(root) || ts.isPropertyAssignment(root)) &&
    (ts.isIdentifier(root.name) || ts.isStringLiteral(root.name)) &&
    root.name.text === 'root'
  );
}

function summarize(file: string, text: string, backend: boolean): Summary {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const links: Link[] = [];
  const clients = new Set<string>(),
    hooks = new Set<string>(),
    routers = new Set<string>();
  const factories = new Set<string>(),
    hookFactories = new Set<string>(),
    constructors = new Set<string>();
  const staticImports = new Map<string, ts.Identifier>();
  for (const { node, specifier } of collectImportReferences(source))
    links.push({ kind: 'import', target: specifier, at: symbolAt(node) });
  for (const stmt of source.statements) {
    if (
      !ts.isImportDeclaration(stmt) ||
      !ts.isStringLiteral(stmt.moduleSpecifier) ||
      stmt.importClause?.isTypeOnly
    )
      continue;
    const module = stmt.moduleSpecifier.text;
    const bindings = stmt.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    const local = module.startsWith('./') || module.startsWith('../');
    for (const e of bindings.elements) {
      if (e.isTypeOnly) continue;
      const name = (e.propertyName ?? e.name).text;
      if (name === 'Hono' && module === 'hono') constructors.add(e.name.text);
      if (name === 'serveStatic' && module === staticModule) staticImports.set(e.name.text, e.name);
      if (
        name === 'createClient' &&
        (module === '@workspace/api-client' || (local && /\/client(?:\.[cm]?[jt]s)?$/.test(module)))
      )
        factories.add(e.name.text);
      if (
        name === 'createHooks' &&
        (module === '@workspace/api-client/hooks' ||
          (local && /\/hooks(?:\.[cm]?[jt]s)?$/.test(module)))
      )
        hookFactories.add(e.name.text);
    }
  }
  const staticAssets = staticHandlers(source, staticImports);
  const analyzeRequest = requestAnalyzer(source);
  const properties = new Map<string, PropertySpan>();
  function visit(n: ts.Node) {
    const property = propertyUse(n);
    if (property?.text) {
      const first = properties.get(property.text);
      if (first ? property.getStart(source) < first[1] : properties.size < 4096)
        properties.set(property.text, propertySpan(property));
    }
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      const init = n.initializer;
      if (
        ts.isNewExpression(init) &&
        ts.isIdentifier(init.expression) &&
        constructors.has(init.expression.text)
      )
        routers.add(n.name.text);
      if (ts.isCallExpression(init) && ts.isIdentifier(init.expression)) {
        if (factories.has(init.expression.text)) clients.add(n.name.text);
        if (hookFactories.has(init.expression.text)) hooks.add(n.name.text);
      }
    }
    if (ts.isCallExpression(n)) {
      const expr = n.expression;
      const name = ts.isPropertyAccessExpression(expr)
        ? expr.name.text
        : ts.isIdentifier(expr)
          ? expr.text
          : '';
      const [first, second] = n.arguments;
      if (
        (expr.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(expr) && expr.text === 'require')) &&
        (!first || !ts.isStringLiteralLike(first))
      )
        links.push({ kind: 'import', at: symbolAt(n) });
      if (ts.isPropertyAccessExpression(expr) && ts.isPropertyAccessExpression(expr.expression)) {
        const target = expr.expression;
        if (ts.isIdentifier(target.expression)) {
          const receiver = target.expression.text;
          const operation = clients.has(receiver)
            ? name
            : hooks.has(receiver) && /^use[A-Z]/.test(name)
              ? name.charAt(3).toLowerCase() + name.slice(4)
              : undefined;
          if (operation)
            links.push({
              kind: 'operation',
              target: target.name.text + '/client/' + operation,
              at: symbolAt(expr),
            });
        }
      }
      const method = name.toUpperCase();
      const registration =
        backend &&
        ts.isPropertyAccessExpression(expr) &&
        verbs.has(name.toUpperCase()) &&
        !!first &&
        !!second &&
        ((ts.isIdentifier(expr.expression) && routers.has(expr.expression.text)) ||
          expr.expression.getText().match(/(?:^|\.)(?:app|api|server|router|routes|hono)$/i));
      if (name === 'fetch') {
        const variants = analyzeRequest(n);
        links.push({
          kind: 'request',
          at: symbolAt(n),
          ...(variants?.length === 1 ? variants[0] : variants && { variants }),
        });
      } else if (registration) {
        const path =
          first && ts.isStringLiteralLike(first) ? first.text.split(/[?#]/)[0] : undefined;
        const staticRoute =
          method === 'GET' &&
          !!path &&
          path.length <= 241 &&
          !!first &&
          ts.isStringLiteralLike(first) &&
          first.text === path &&
          staticPathShape.test(path) &&
          n.arguments.length === 2 &&
          !!second &&
          staticAssetHandler(second, staticAssets);
        // Never retain headers, query strings, absolute URLs or dynamic expression text.
        links.push({
          kind: 'route',
          at: symbolAt(n),
          ...(path && (pathShape.test(path) || staticRoute) && method
            ? { method, target: path }
            : {}),
        });
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(source);
  return { links, properties: [...properties.values()] };
}

type Alias = { pattern: string; targets: string[] };
async function readAliases(
  fs: SrijikaProjectFileSystem,
  root: string,
  hashes: string[],
): Promise<Alias[]> {
  const aliases: Alias[] = [];
  for (const name of ['tsconfig.json', 'jsconfig.json']) {
    const file = posix.join(root, name);
    if (!(await fs.isRegularFile(file))) continue;
    const { source } = await fs.readText(file, 256 * 1024);
    hashes.push(file + ':' + digest(source));
    const result = ts.parseConfigFileTextToJson(file, source);
    if (result.error) throw new Error('Cannot read path aliases in ' + file);
    const options = (result.config as { compilerOptions?: ts.CompilerOptions } | undefined)
      ?.compilerOptions;
    if (!options?.paths || typeof options.paths !== 'object') continue;
    const base = typeof options.baseUrl === 'string' ? options.baseUrl : '.';
    for (const [pattern, targets] of Object.entries(options.paths)) {
      if (!Array.isArray(targets) || targets.some((v) => typeof v !== 'string')) continue;
      if (aliases.length >= 256 || targets.length > 64)
        throw new Error('Too many path aliases in ' + file);
      aliases.push({ pattern, targets: targets.map((t) => posix.join(root, base, t)) });
    }
  }
  return aliases;
}

function importResolver(aliases: Alias[]) {
  // Local aliases take precedence. A catch-all can still name an external package.
  const paths = Object.fromEntries(
    aliases.map(({ pattern, targets }) => [pattern, targets] as const).reverse(),
  );
  return typeScriptResolver({ paths, allowExternalFallback: () => true });
}

export async function projectImportResolver(fs: SrijikaProjectFileSystem, prefix: string) {
  const local = prefix ? await readAliases(fs, prefix, []) : [];
  return importResolver([...local, ...(await readAliases(fs, '', []))]);
}

export function samePath(path: string, route: Route) {
  if (route.staticAssets)
    return (
      path.startsWith(route.path.slice(0, -1)) &&
      !path.split('/').some((segment) => segment === '.' || segment === '..')
    );
  const a = path.split('/'),
    b = route.path.split('/');
  return a.length === b.length && b.every((s, i) => (s.startsWith(':') ? !!a[i] : a[i] === s));
}

export async function listScriptPaths(fs: SrijikaProjectFileSystem, apps: ServiceApp[]) {
  return (
    await fs.walkFiles(
      apps.length ? [...apps.map((a) => a.root), 'tests', 'test', 'packages', 'e2e'] : [''],
      {
        maximumFiles: 8192,
        batchValidation: true,
        maximumEntries: 65536,
        ignoredDirectoryNames: SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
        allowIgnoredDirectorySymlinks: true,
        acceptFile: (name) => script.test(name) && !name.endsWith('.d.ts'),
      },
    )
  ).map(({ relativePath }) => relativePath);
}

export async function sourceImpact(
  fs: SrijikaProjectFileSystem,
  cache: ImpactCache,
  model: BackendModel,
  apps: ServiceApp[],
  part: ImpactPart,
  hashes: string[],
  standaloneReact = false,
  snapshot?: ReadonlyMap<string, SrijikaSafeTextFile>,
  listed?: string[],
) {
  const appOf = (file: string) => apps.find((a) => file.startsWith(a.root + '/'));
  const aliases = new Map<string, Alias[]>();
  for (const root of ['', ...apps.map((a) => a.root)])
    aliases.set(root, await readAliases(fs, root, hashes));
  const paths = listed ?? (await listScriptPaths(fs, apps));
  const apiRoot = apps.find((a) => a.kind === 'api')?.root ?? '';
  for (const { file } of model.resources) {
    if (nativeReader(file)) paths.push(posix.join(apiRoot, file));
  }
  if (paths.length > 8192) throw new Error('Source graph exceeds 8192 files.');
  const context = digest(JSON.stringify(['imports-v3', hashes, apps]));
  const files = new Map<string, Summary>();
  const content = new Map<string, string>();
  let budget = 32 * 1024 * 1024,
    links = 0;
  const read = async (file: string) => {
    const prefix = apiRoot ? apiRoot + '/' : '';
    const known = file.startsWith(prefix) ? snapshot?.get(file.slice(prefix.length)) : undefined;
    return { file, ...(known ?? (await fs.readText(file, 512 * 1024))) };
  };
  await cache.analyze(
    apps.map((app) => app.root),
    async () => {
      for await (const { file, source, size } of readBatches(paths, read)) {
        const app = appOf(file);
        budget -= size;
        if (budget < 0) throw new Error('Source graph exceeds 32 MiB.');
        const hash = digest(source);
        hashes.push(file + ':' + hash);
        const backend = !standaloneReact && (app?.kind === 'api' || !apps.length);
        const key = context + (backend ? 'api:' : 'ui:') + hash;
        const summary: Summary = nativeReader(file)
          ? { links: [] }
          : cache.read(file, key, source, () => summarize(file, source, backend));
        for (const link of summary.links) links += link.variants?.length ?? 1;
        if (links > 65536) throw new Error('Source graph exceeds 65536 references.');
        files.set(file, summary);
        content.set(file, hash);
        part.nodes.push({
          id: 'file/' + file,
          kind: nativeReader(file) ? 'contract' : sourceKind(file),
          label: posix.basename(file),
          location: { ...sourceAt(file), start: 0, end: source.length },
          ...(app && { app: app.id }),
        });
        recordProperties(part.nodes[part.nodes.length - 1]!, fs.root, hash, summary.properties);
      }
    },
  );
  const routes: Route[] = [],
    clients = new Set<string>();
  const edge = (from: string, to: string, reason: string, at: ImpactLocation) =>
    part.edges.push({ from, to, reason, location: at });
  for (const resource of model.resources) {
    const file = posix.join(apiRoot, resource.file);
    if (files.has(file)) {
      edge('file/' + file, resource.id, 'Declares resource', {
        ...model.locations[resource.id]!,
        file,
      });
      for (const name of Object.keys(resource.fields)) {
        const field = resource.id + '/field/' + name;
        const loc = model.locations[field]!;
        edge('file/' + file, field, 'Declares field', {
          ...loc,
          file: posix.join(apiRoot, loc.file),
        });
      }
    }
    for (const [op, { method, path }] of Object.entries(resource.operations)) {
      const key = resource.id + '/operation/' + op,
        id = resource.id + '/contract/' + op;
      const loc = model.locations[key]!;
      const at = { ...loc, file: posix.join(apiRoot, loc.file) };
      part.nodes.push({
        id,
        kind: 'contract',
        label: method + ' ' + path,
        resource: resource.id,
        location: at,
      });
      edge(id, key, 'Describes operation', at);
      const client = resource.id + '/client/' + op;
      clients.add(client);
      edge(client, id, 'Uses public contract', at);
      routes.push({ id, method, path });
      if (model.bindings?.registration) continue;
      const action = posix.join(
        apiRoot,
        'src/features',
        resource.id,
        'operations',
        op,
        op + '.action.ts',
      );
      if (files.has(action)) edge(key, 'file/' + action, 'Runs custom action', at);
    }
  }
  for (const route of model.bindings?.routes ?? []) {
    if (route.access === 'external' || !route.canonical)
      routes.push({ id: routeId(route), method: route.method, path: route.path });
  }
  const requests: { id: string; link: Link }[] = [];
  const indexed = new Set(files.keys());
  const resolvers = new Map<string, ReturnType<typeof typeScriptResolver>>();
  for (const [root, local] of aliases)
    resolvers.set(root, importResolver(root ? [...local, ...aliases.get('')!] : local));
  const incremental = cache.graph(
    digest(JSON.stringify([context, standaloneReact, [...clients]])),
    content,
    links,
  );
  const routeFiles = new Map<string, string>();
  for (const [file, summary] of files) {
    const build = () => resolveSourcePart(file, summary);
    const resolved = incremental?.read(file, build) ?? build();
    for (const node of resolved.nodes) part.nodes.push(node);
    for (const item of resolved.edges) part.edges.push(item);
    for (const route of resolved.routes) {
      routes.push(route);
      if (incremental) routeFiles.set(route.id, file);
    }
    for (const request of resolved.requests) requests.push(request);
  }

  function resolveSourcePart(file: string, summary: Summary): SourcePart {
    const local: SourcePart = { nodes: [], edges: [], requests: [], routes: [] };
    const connect = (from: string, to: string, reason: string, location: ImpactLocation) =>
      local.edges.push({ from, to, reason, location });
    const app = appOf(file),
      from = 'file/' + file;
    const resolve = resolvers.get(app?.root ?? '')!;
    let ordinal = 0;
    for (const link of summary.links) {
      const { kind, at, target, method } = link;
      if (kind === 'import') {
        const resolved = target ? resolve(file, target, indexed) : undefined;
        if (resolved?.kind === 'local')
          connect(from, 'file/' + resolved.path, 'Imports module', at);
        else if (
          !target ||
          resolved?.kind === 'ambiguous' ||
          (resolved?.kind === 'unresolved' &&
            !/\.(?:css|scss|less|sass)(?:[?#].*)?$/i.test(target) &&
            (!standaloneReact || script.test(target) || !posix.extname(target)))
        ) {
          const id =
            'uncertain/import/' + digest(file + ':' + at.line + ':' + at.column).slice(0, 24);
          local.nodes.push({
            id,
            kind: 'uncertain',
            label: !target
              ? 'Dynamic import'
              : resolved?.kind === 'ambiguous'
                ? 'Ambiguous local import'
                : 'Unresolved local import',
            location: at,
          });
          connect(from, id, 'Declare an explicit connection', at);
        }
        continue;
      }
      if (kind === 'operation' && target) {
        if (!clients.has(target)) continue;
        if (app && app.kind !== 'api') {
          const id = 'screen/' + app.id + '/' + file;
          local.nodes.push({
            id,
            kind: 'screen',
            app: app.id,
            label: app.id + ' · ' + file,
            location: at,
          });
          connect(id, target, 'Calls typed client method', at);
          connect(from, id, 'Contains client call', at);
        } else connect(from, target, 'Calls typed client method', at);
        continue;
      }
      if (kind !== 'route' && kind !== 'request') continue;
      const id = kind + '/' + file + '#' + ++ordinal;
      const wildcard = kind === 'route' && !!target && staticPathShape.test(target);
      const staticAssets = wildcard && resolve(file, staticModule, indexed).kind === 'external';
      const label =
        method && target && (!wildcard || staticAssets)
          ? (staticAssets ? 'Static assets ' : '') + method + ' ' + target
          : link.variants
            ? link.variants.length + ' local request variants'
            : 'Dynamic ' + kind;
      local.nodes.push({ id, kind, label, location: at, ...(app && { app: app.id }) });
      if (kind === 'route') {
        connect(id, from, 'Registered in module', at);
        if (target && method && (!wildcard || staticAssets))
          local.routes.push({ id, method, path: target, ...(staticAssets && { staticAssets }) });
      } else {
        connect(from, id, 'Makes Fetch request', at);
        local.requests.push({ id, link });
      }
    }
    return local;
  }

  const candidates = requests.reduce((total, { link }) => total + (link.variants?.length ?? 1), 0);
  if (routes.length * candidates > 4000000)
    throw new Error('Too many possible request and route combinations.');
  for (const { id, link } of requests) {
    const { at } = link;
    const matches = new Set<string>();
    let uncertain: string | undefined;
    for (const { target, method } of link.variants ?? [link]) {
      const hits =
        target && method ? routes.filter((r) => r.method === method && samePath(target, r)) : [];
      if (hits.length === 1) matches.add(hits[0]!.id);
      else uncertain = hits.length ? 'Ambiguous route' : 'Unresolved request';
    }
    for (const route of matches) {
      edge(id, route, 'Matches local route', at);
      const provider = routeFiles.get(route);
      if (provider) incremental?.depend(at.file, provider);
    }
    if (uncertain) {
      const unresolved = 'uncertain/' + id;
      part.nodes.push({
        id: unresolved,
        kind: 'uncertain',
        label: uncertain,
        location: at,
      });
      edge(id, unresolved, 'Declare an explicit connection', at);
    }
  }
}
