import typescript from 'typescript';
import type { collectImportReferences } from '@srijika/architecture-rules';

type ModuleReference = ReturnType<typeof collectImportReferences>[number];

export function libraryPackage(specifier: string) {
  return specifier
    .split('/')
    .slice(0, specifier.startsWith('@') ? 2 : 1)
    .join('/');
}

export function sourceLocation(node: typescript.Node) {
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
    local: typescript.Identifier | typescript.StringLiteral | null,
    location: typescript.Node,
    type = typeOnly,
  ) => ({
    exportName,
    localName: local?.text ?? null,
    typeOnly: type,
    ...sourceLocation(location),
  });

  if (typescript.isImportDeclaration(declaration) || typescript.isExportDeclaration(declaration)) {
    const clause = typescript.isImportDeclaration(declaration)
      ? declaration.importClause
      : undefined;
    if (clause?.name) yield binding('default', clause.name, clause.name);
    const names = typescript.isExportDeclaration(declaration)
      ? declaration.exportClause
      : clause?.namedBindings;
    if (names && (typescript.isNamespaceImport(names) || typescript.isNamespaceExport(names))) {
      yield binding('*', names.name, names.name);
    } else if (names?.elements.length) {
      for (const entry of names.elements) {
        const original = entry.propertyName ?? entry.name;
        yield binding(original.text, entry.name, original, typeOnly || entry.isTypeOnly);
      }
    } else if (!clause?.name) {
      yield binding(
        typescript.isExportDeclaration(declaration) ? '*' : '<side-effect>',
        null,
        node,
      );
    }
  } else if (
    typescript.isLiteralTypeNode(declaration) &&
    typescript.isImportTypeNode(declaration.parent)
  ) {
    let name = declaration.parent.qualifier;
    while (name && typescript.isQualifiedName(name)) name = name.left;
    yield binding(name?.text ?? '*', null, name ?? node);
  } else {
    const local =
      typescript.isExternalModuleReference(declaration) &&
      typescript.isImportEqualsDeclaration(declaration.parent)
        ? declaration.parent.name
        : null;
    yield binding('*', local, node);
  }
}
