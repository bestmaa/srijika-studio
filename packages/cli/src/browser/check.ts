import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import ts from 'typescript';
import type { SrijikaProjectFileSystem } from '@srijika/developer-engine';
import { readLevels } from './levels.js';
import { templateName, vendorFiles, type Template } from './templates.js';

export const browserConfig = 'srijika.browser.json';
export const manifest = 'public/levels.json';

export async function profile(fs: SrijikaProjectFileSystem) {
  const data: unknown = JSON.parse((await fs.readText(browserConfig, 4096)).source);
  if (
    !data ||
    typeof data !== 'object' ||
    !('version' in data) ||
    data.version !== 1 ||
    !('template' in data)
  )
    throw new Error('Invalid browser project configuration.');
  if (await fs.isRegularFile('srijika.config.json'))
    throw new Error('Use separate roots for browser and React projects.');
  return templateName(data.template);
}

type Issue = { file: string; line: number; message: string };
// Hash pinned distribution files so an authored module cannot claim a vendor exemption.
const pinned: Record<string, string> = {
  'phaser.min.js': 'e92ddef111ba42e92d316979c732311757093688ea1810591cb7aa2858eba7a7',
  'three.core.min.js': '61ba0df005b05991361d040d8ff670e1aadfd0ce7aeebd1fdb0725957a8957de',
  'three.module.min.js': 'e2b5ee6bccd38fd6d8a2428546b83c5f2426d84b152ef82be8055556e3b40eb6',
};
const entry = 'public/src/main.js';
const ownerPath =
  /^public\/src\/(features|shared)\/[a-z][a-z0-9-]*(?:\/slots\/[a-z][a-z0-9-]*(?:\/parts\/[a-z][a-z0-9-]*)?)?\/[a-z][a-z0-9.-]*\.m?js$/;
const script = /\.(?:[mc]?[jt]sx?)$/i;

function imports(path: string, source: string, issues: Issue[]) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const deps: { target: string; line: number }[] = [];
  function visit(node: ts.Node) {
    const spec =
      ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
        ? node.moduleSpecifier
        : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
          ? node.arguments[0]
          : undefined;
    if (spec) {
      const line = file.getLineAndCharacterOfPosition(spec.getStart(file)).line + 1;
      if (
        !ts.isStringLiteralLike(spec) ||
        !/^\.\.?\//.test(spec.text) ||
        /[?#%\\]/.test(spec.text)
      ) {
        issues.push({ file: path, line, message: 'Use a literal relative browser module path.' });
      } else deps.push({ target: posix.join(posix.dirname(path), spec.text), line });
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

export function validate(files: Map<string, string>, kind: Template) {
  const diagnostics: Issue[] = [];
  const dependencies = new Map<string, string[]>();
  const vendors = vendorFiles[kind].map((file) => 'public/vendor/' + posix.basename(file));
  for (const required of [entry, 'public/index.html', ...(kind === 'phaser' ? [manifest] : [])]) {
    if (!files.has(required))
      diagnostics.push({ file: required, line: 1, message: 'Missing required file.' });
  }
  for (const [file, source] of files) {
    if (file === manifest && kind === 'phaser') {
      try {
        readLevels(source);
      } catch (error) {
        diagnostics.push({ file, line: 1, message: String(error) });
      }
    }
    if (
      /\.html?$/i.test(file) &&
      (/<script\b[^>]*>\s*[^\s<]/i.test(source) || /\son\w+\s*=/i.test(source))
    ) {
      diagnostics.push({ file, line: 1, message: 'Move inline JavaScript into a checked module.' });
    }
    if (!script.test(file)) continue;
    if (vendors.includes(file)) {
      if (createHash('sha256').update(source).digest('hex') !== pinned[posix.basename(file)])
        diagnostics.push({
          file,
          line: 1,
          message:
            'Unexpected engine content. Reinstall the pinned package and run npm run vendor.',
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
      !(file === 'tools/vendor.mjs' && kind !== 'vanilla') &&
      !ownerPath.test(file)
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
    if (file === 'tools/vendor.mjs') continue;
    const edges: string[] = [];
    for (const { target, line } of imports(file, source, diagnostics)) {
      if (!files.has(target) && !vendors.includes(target))
        diagnostics.push({ file, line, message: 'Missing module ' + target });
      else if (!allowed(file, target))
        diagnostics.push({ file, line, message: 'Private owner import ' + target });
      else edges.push(target);
    }
    dependencies.set(file, edges);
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
  return {
    template: kind,
    checkedFiles: dependencies.size,
    diagnostics,
    imports: Object.fromEntries(dependencies),
  };
}

export async function inspectBrowser(fs: SrijikaProjectFileSystem, kind: Template) {
  const acceptFile = (file: string) =>
    script.test(file) || /\.html?$/i.test(file) || file === 'levels.json';
  const entries = await fs.readDirectory('', { maximumEntries: 2500 });
  const roots = entries
    .filter((item) => item.isDirectory() && item.name !== '.git' && item.name !== 'node_modules')
    .map((item) => item.name);
  const paths = await fs.walkFiles(roots, {
    maximumFiles: 2500,
    maximumEntries: 20000,
    acceptFile,
  });
  const files = new Map<string, string>();
  let remaining = 16 * 1024 * 1024;
  for (const path of [
    ...entries.filter((item) => item.isFile() && acceptFile(item.name)).map((item) => item.name),
    ...paths.map((item) => item.relativePath),
  ].sort()) {
    const vendor = vendorFiles[kind].some(
      (file) => 'public/vendor/' + posix.basename(file) === path,
    );
    const data = await fs.readText(path, Math.min(vendor ? 2097152 : 262144, remaining));
    remaining -= data.size;
    files.set(path, data.source);
  }
  return validate(files, kind);
}
