import { posix } from 'node:path';
import ts from 'typescript';
import {
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  type SrijikaProjectFileSystem,
} from '../../../project-filesystem.js';
import { digest } from '../files.js';
import { localResolver } from './resolution.js';

// Static local evidence only. A computed import is never treated as proof of absence.
function references(
  path: string,
  source: string,
  name: string,
  roots: string[],
  resolve: (text: string) => readonly string[],
) {
  const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest);
  const unresolved = (text: string) => {
    const specifier = text.replaceAll('\\', '/').split(/[?#]/u)[0]!.toLowerCase();
    const candidates = resolve(text).map((candidate) => candidate.toLowerCase());
    return (
      specifier.split('/').includes(name) ||
      roots.some((dir) =>
        candidates.some((resolved) => resolved === dir || resolved.startsWith(dir + '/')),
      )
    );
  };
  function visit(node: ts.Node): boolean {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const ref = node.moduleSpecifier;
      if (ref && (!ts.isStringLiteralLike(ref) || unresolved(ref.text))) return true;
    }
    if (
      ts.isExternalModuleReference(node) &&
      (!ts.isStringLiteralLike(node.expression) || unresolved(node.expression.text))
    )
      return true;
    if (ts.isCallExpression(node)) {
      const fn = node.expression;
      if (
        fn.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(fn) && fn.text === 'require') ||
        (ts.isPropertyAccessExpression(fn) &&
          (fn.name.text === 'require' ||
            (fn.name.text === 'resolve' &&
              ts.isIdentifier(fn.expression) &&
              fn.expression.text === 'require') ||
            (ts.isMetaProperty(fn.expression) &&
              ['resolve', 'glob', 'globEager'].includes(fn.name.text))))
      ) {
        const ref = node.arguments[0];
        if (!ref || !ts.isStringLiteralLike(ref) || unresolved(ref.text) || ref.text.includes('*'))
          return true;
      }
    }
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteralLike(node.argument.literal) &&
      unresolved(node.argument.literal.text)
    )
      return true;
    return ts.forEachChild(node, visit) || false;
  }
  return tree.referencedFiles.some(({ fileName }) => unresolved(fileName)) || visit(tree);
}

export async function localReferences(
  fs: SrijikaProjectFileSystem,
  name: string,
  registry: string,
  owned: string[],
) {
  const roots = [...new Set(owned.map((path) => posix.dirname(path).toLowerCase()))];
  const files = await fs.walkFiles([''], {
    maximumFiles: 5000,
    allowIgnoredDirectorySymlinks: true,
    maximumEntries: 40000,
    ignoredDirectoryNames: SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
    acceptFile: (file) => /\.[cm]?[jt]sx?$|^(?:tsconfig.*|jsconfig.*|package)\.json$/iu.test(file),
  });
  const resolve = await localResolver(fs, new Set(files.map((file) => file.relativePath)));
  const affected: string[] = [];
  const inputs: string[] = [];
  let total = 0;
  for (const { relativePath: path } of files) {
    if (path === registry || owned.includes(path)) continue;
    const { source, size } = await fs.readText(path, 1024 * 1024);
    total += size;
    if (total > 32 * 1024 * 1024)
      throw new Error('Module reference scan exceeds 32 MiB. Review manually.');
    inputs.push(path, digest(source));
    if (
      path.endsWith('.json')
        ? source.toLowerCase().includes('/modules/' + name) ||
          /^(ts|js)config.+\.json$/iu.test(posix.basename(path))
        : references(path, source, name, roots, resolve(path))
    )
      affected.push(path);
  }
  return { affected, revision: digest(JSON.stringify(inputs)) };
}
