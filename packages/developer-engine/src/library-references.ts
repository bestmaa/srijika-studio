import ts from 'typescript';
import type { collectImportReferences } from '@srijika/architecture-rules';

type ModuleReference = ReturnType<typeof collectImportReferences>[number];

export function libraryPackage(specifier: string) {
  return specifier
    .split('/')
    .slice(0, specifier.startsWith('@') ? 2 : 1)
    .join('/');
}

export function sourceLocation(node: ts.Node) {
  const file = node.getSourceFile();
  const start = node.getStart(file);
  const { line, character } = file.getLineAndCharacterOfPosition(start);
  return { file: file.fileName, line: line + 1, column: character + 1, start, end: node.end };
}

// Preserve the exported name and the project's binding separately. Mixed clauses
// such as { Map as Floor, type Options } do not share one type-only flag.
export function* libraryBindings({ node, typeOnly }: ModuleReference) {
  const declaration = node.parent;
  const binding = (
    exportName: string,
    local: ts.Identifier | ts.StringLiteral | null,
    location: ts.Node,
    type = typeOnly,
  ) => ({
    exportName,
    localName: local?.text ?? null,
    typeOnly: type,
    ...sourceLocation(location),
  });

  if (ts.isImportDeclaration(declaration) || ts.isExportDeclaration(declaration)) {
    const clause = ts.isImportDeclaration(declaration) ? declaration.importClause : undefined;
    if (clause?.name) yield binding('default', clause.name, clause.name);
    const names = ts.isExportDeclaration(declaration)
      ? declaration.exportClause
      : clause?.namedBindings;
    if (names && (ts.isNamespaceImport(names) || ts.isNamespaceExport(names))) {
      yield binding('*', names.name, names.name);
    } else if (names?.elements.length) {
      for (const entry of names.elements) {
        const original = entry.propertyName ?? entry.name;
        yield binding(original.text, entry.name, original, typeOnly || entry.isTypeOnly);
      }
    } else if (!clause?.name) {
      yield binding(ts.isExportDeclaration(declaration) ? '*' : '<side-effect>', null, node);
    }
  } else if (ts.isLiteralTypeNode(declaration) && ts.isImportTypeNode(declaration.parent)) {
    let name = declaration.parent.qualifier;
    while (name && ts.isQualifiedName(name)) name = name.left;
    yield binding(name?.text ?? '*', null, name ?? node);
  } else {
    const local =
      ts.isExternalModuleReference(declaration) && ts.isImportEqualsDeclaration(declaration.parent)
        ? declaration.parent.name
        : null;
    yield binding('*', local, node);
  }
}
