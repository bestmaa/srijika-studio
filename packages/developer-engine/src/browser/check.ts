import { owner, assetGraph, type BrowserEdge, type Issue } from './graph.js';
import { checkJavaScript } from './typing.js';
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import ts from 'typescript';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { gameLevelEdges } from '../game-rules/graph.js';
import { levelEdges } from './levels.js';
import { browserFileLimit, previewLimits } from './preview.js';
import { libraries, parseProfile, withoutMaps, type BrowserProfile } from './libraries.js';

export const browserConfig = 'srijika.browser.json';
export const manifest = 'public/levels.json';

export async function profile(fs: SrijikaProjectFileSystem) {
  if (await fs.isRegularFile('srijika.config.json'))
    throw new Error('React projects use owned js/ modules without a second project marker.');
  const source = (await fs.readText(browserConfig, 65536)).source;
  return { ...parseProfile(source), source };
}

const entry = 'public/src/main.js';
const ownerPath =
  /^public\/src\/(features|shared)\/[a-z][a-z0-9-]*(?:\/slots\/[a-z][a-z0-9-]*(?:\/parts\/[a-z][a-z0-9-]*)?)?\/[a-z][a-z0-9.-]*\.m?js$/;
const ownerTest = /^tests\/owners\/([a-z][a-z0-9-]*)\/[a-z][a-z0-9.-]*\.test\.m?js$/;
const projectTest = /^tests\/[a-z][a-z0-9.-]*\.test\.m?js$/;
const script = /\.(?:[mc]?[jt]sx?)$/i;

function imports(
  path: string,
  source: string,
  issues: Issue[],
  resolve: ReturnType<typeof libraries>,
  call: ReturnType<typeof assetGraph>['call'],
) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const test = ownerTest.test(path) || projectTest.test(path);
  const deps: { target: string; line: number }[] = [];
  function visit(node: ts.Node) {
    call(file, node);
    const spec =
      ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
        ? node.moduleSpecifier
        : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
          ? node.arguments[0]
          : undefined;
    if (spec) {
      const line = file.getLineAndCharacterOfPosition(spec.getStart(file)).line + 1;
      if (!ts.isStringLiteralLike(spec) || spec.text.includes('\\')) {
        issues.push({ file: path, line, message: 'Use a literal ES module specifier.' });
      } else if (!test || (spec.text !== 'node:test' && spec.text !== 'node:assert/strict')) {
        const target = resolve(spec.text, path);
        if (target) deps.push({ target, line });
        else
          issues.push({
            file: path,
            line,
            message: 'Declare the dependency or add an import map for ' + spec.text,
          });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return deps;
}

function allowed(from: string, to: string) {
  if (to === entry || to === 'tools/vendor.mjs') return false;
  if (to.startsWith('public/vendor/')) return from !== 'tools/vendor.mjs';
  if (!ownerPath.test(to)) return false;
  const owner = posix.dirname(to);
  if (owner.startsWith('public/src/shared/') && owner.split('/').length === 4) return true;
  if (from === entry) return owner.split('/').length === 4;
  return (
    posix.dirname(from) === owner ||
    (owner.startsWith(posix.dirname(from) + '/') &&
      owner.split('/').length === posix.dirname(from).split('/').length + 2)
  );
}

interface BrowserCheckOptions {
  rejectNoCheck?: boolean;
  preview?: ReadonlyMap<string, string | null>;
}

export function validate(
  files: Map<string, string>,
  config: BrowserProfile,
  options: BrowserCheckOptions = {},
) {
  const revision = createHash('sha256');
  revision.update(
    JSON.stringify([
      config.checkJs,
      config.bundled,
      config.gridVersion ?? config.grid,
      ...config.vendor,
    ]),
  );
  if (options.rejectNoCheck) revision.update('reject-no-check');
  for (const file of [...files.keys()].sort())
    revision.update(JSON.stringify([file, files.get(file)]));
  const diagnostics: Issue[] = [];
  const dependencies = new Map<string, string[]>();
  const resolve = libraries(files);
  const graph: BrowserEdge[] = [];
  const assets = assetGraph(files, config.vendor, diagnostics, graph);
  for (const required of [entry, 'public/index.html', ...(config.grid ? [manifest] : [])]) {
    if (!files.has(required))
      diagnostics.push({ file: required, line: 1, message: 'Missing required file.' });
  }
  for (const [file, source] of files) {
    assets.document(file, source);
    if (file === manifest && config.grid) {
      try {
        (config.gridVersion === 2 ? gameLevelEdges : levelEdges)(
          source,
          file,
          files,
          graph,
          diagnostics,
        );
      } catch (error) {
        diagnostics.push({ file, line: 1, message: String(error) });
      }
    }
    if (
      /\.html?$/i.test(file) &&
      (/<script\b[^>]*>\s*[^\s<]/i.test(withoutMaps(source)) || /\son\w+\s*=/i.test(source))
    ) {
      diagnostics.push({ file, line: 1, message: 'Move inline JavaScript into a checked module.' });
    }
    if (!script.test(file)) continue;
    if (config.vendor.has(file)) {
      if (createHash('sha256').update(source).digest('hex') !== config.vendor.get(file))
        diagnostics.push({
          file,
          line: 1,
          message:
            'Unexpected vendor content. Verify the installed package and the configured digest.',
        });
      continue;
    }
    const lines = source.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').length;
    if (lines > 28)
      diagnostics.push({
        file,
        line: 29,
        message: 'Split this file into owned modules. Found ' + lines + ' lines, maximum 28.',
      });
    if (
      file !== entry &&
      file !== 'tools/vendor.mjs' &&
      !(config.bundled && file === 'tools/build.mjs') &&
      !ownerPath.test(file) &&
      !ownerTest.test(file) &&
      !projectTest.test(file)
    )
      diagnostics.push({
        file,
        line: 1,
        message: 'Expected an owned browser script under public/src/features or public/src/shared.',
      });
    const syntax = ts.transpileModule(source, {
      fileName: file,
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.ESNext,
        allowJs: true,
      },
    });
    for (const diagnostic of syntax.diagnostics ?? []) {
      diagnostics.push({
        file,
        line: diagnostic.file
          ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1
          : 1,
        message: ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '),
      });
    }
    if (file === 'tools/vendor.mjs' || file === 'tools/build.mjs') continue;
    const testOwner = ownerTest.exec(file)?.[1];
    const edges: string[] = [];
    for (const { target, line } of imports(file, source, diagnostics, resolve, assets.call)) {
      graph.push({
        from: file,
        to: target,
        kind: file.startsWith('tests/') ? 'test' : 'import',
        line,
      });
      if (target.startsWith('npm:') || target.startsWith('https://')) edges.push(target);
      else if (!files.has(target) && !config.vendor.has(target))
        diagnostics.push({ file, line, message: 'Missing module ' + target });
      else if (
        testOwner &&
        target.startsWith('public/src/features/') &&
        !target.startsWith('public/src/features/' + testOwner + '/')
      )
        diagnostics.push({ file, line, message: 'Private owner import ' + target });
      else if (!(file.startsWith('tests/') && ownerPath.test(target)) && !allowed(file, target))
        diagnostics.push({ file, line, message: 'Private owner import ' + target });
      else edges.push(target);
    }
    dependencies.set(file, edges);
  }
  for (const edge of graph)
    if (
      edge.kind === 'behavior' &&
      files.has(edge.to) &&
      !graph.some((link) => link.kind === 'import' && link.to === edge.to)
    ) {
      diagnostics.push({
        file: manifest,
        line: edge.line,
        message: 'Import ' + edge.to + ' from its owning feature and register the behavior.',
      });
    }
  const seen = new Set<string>(),
    active = new Set<string>();
  function visit(file: string) {
    if (active.has(file)) diagnostics.push({ file, line: 1, message: 'Circular browser import.' });
    if (seen.has(file)) return;
    seen.add(file);
    active.add(file);
    for (const other of dependencies.get(file) ?? []) visit(other);
    active.delete(file);
  }
  for (const file of dependencies.keys()) visit(file);
  if (config.checkJs)
    checkJavaScript(files, dependencies, resolve, diagnostics, options.rejectNoCheck);
  return {
    profile: 'browser' as const,
    revision: revision.digest('hex'),
    checkedFiles: dependencies.size,
    diagnostics: diagnostics.map((issue) => ({ ...issue, owner: owner(issue.file) })),
    edges: graph,
    imports: Object.fromEntries(dependencies),
  };
}

export async function inspectBrowser(
  fs: SrijikaProjectFileSystem,
  config: BrowserProfile,
  options?: BrowserCheckOptions,
) {
  const acceptFile = (file: string) =>
    script.test(file) || /\.(html?|css)$/i.test(file) || file === 'levels.json';
  const entries = await fs.readDirectory('', { maximumEntries: browserFileLimit });
  const preview = options?.preview;
  const limits = await previewLimits(fs, entries.length, preview);
  const roots = entries
    .filter(
      (item) =>
        item.isDirectory() &&
        item.name !== '.git' &&
        item.name !== 'node_modules' &&
        !(config.bundled && item.name === 'dist'),
    )
    .map((item) => item.name);
  const paths = await fs.walkFiles(roots, {
    maximumFiles: browserFileLimit,
    ...limits,
    ignoredDirectoryNames: new Set(['node_modules', '.git']),
  });
  const files = new Map<string, string>([[browserConfig, config.source ?? '']]);
  const rootFile = (name: string) => name === 'package.json' || acceptFile(name);
  const top = new Set(
    entries.filter((item) => item.isFile() && rootFile(item.name)).map((item) => item.name),
  );
  const nested = new Set(paths.map((item) => item.relativePath));
  for (const [file, source] of preview ?? []) {
    const selected = file.includes('/') ? nested : top;
    if (source === null) selected.delete(file);
    else if (selected === nested || rootFile(file)) selected.add(file);
  }
  if (nested.size > browserFileLimit)
    throw new Error('Browser preview exceeds the 2500-file safety limit.');
  let remaining = 16 * 1024 * 1024;
  for (const path of [...top, ...nested].sort()) {
    if (path.endsWith('/srijika.browser.json') || path.endsWith('/srijika.config.json'))
      throw new Error('Nested project ' + path + '. Check each app from its own root.');
    if (
      !acceptFile(posix.basename(path)) &&
      path !== 'package.json' &&
      !(config.grid && path.startsWith('public/assets/') && path.endsWith('.json'))
    ) {
      files.set(path, '');
      continue;
    }
    const limit = config.vendor.has(path) ? 12582912 : 262144;
    const proposed = preview?.get(path);
    if (remaining <= 0) throw new Error('Browser source exceeds 16 MiB.');
    if (proposed !== undefined && proposed !== null) {
      const size = Buffer.byteLength(proposed);
      if (size > limit) throw new Error(path + ' exceeds the ' + limit + '-byte read limit.');
      if (size > remaining) throw new Error('Browser preview exceeds 16 MiB of source.');
      remaining -= size;
      files.set(path, proposed);
    } else {
      const data = await fs.readText(path, Math.min(limit, remaining));
      remaining -= data.size;
      files.set(path, data.source);
    }
  }
  return validate(files, config, options);
}

export type BrowserReport = ReturnType<typeof validate>;
export async function inspectBrowserProject(root: string): Promise<BrowserReport> {
  const fs = await SrijikaProjectFileSystem.open(root);
  return inspectBrowser(fs, await profile(fs));
}
