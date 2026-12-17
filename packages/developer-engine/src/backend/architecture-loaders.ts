import ts from 'typescript';

function nodeModule(node: ts.Expression | undefined) {
  return (
    !!node &&
    ts.isStringLiteralLike(node) &&
    (node.text === 'node:module' || node.text === 'module')
  );
}

function unwrap(value: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(value) ||
    ts.isAsExpression(value) ||
    ts.isTypeAssertionExpression(value) ||
    ts.isNonNullExpression(value) ||
    ts.isSatisfiesExpression(value)
  )
    value = value.expression;
  return value;
}

function identifier(value: ts.Expression, name: string) {
  const node = unwrap(value);
  return ts.isIdentifier(node) && node.text === name;
}

function indirectRequire(node: ts.Identifier) {
  const parent = node.parent;
  return (
    (ts.isVariableDeclaration(parent) && parent.initializer === node) ||
    (ts.isBinaryExpression(parent) &&
      parent.right === node &&
      parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) ||
    (ts.isCallExpression(parent) && parent.expression !== node) ||
    (ts.isPropertyAssignment(parent) && parent.initializer === node) ||
    ts.isShorthandPropertyAssignment(parent) ||
    ts.isParenthesizedExpression(parent) ||
    ts.isAsExpression(parent) ||
    ts.isTypeAssertionExpression(parent) ||
    ts.isNonNullExpression(parent) ||
    ts.isSatisfiesExpression(parent)
  );
}

// Recognize loader syntax without evaluating imports or interpreting application functions.
export function untraceableLoader(tree: ts.SourceFile) {
  const namespaces = new Set<string>();
  for (const statement of tree.statements) {
    if (
      ts.isImportEqualsDeclaration(statement) &&
      !statement.isTypeOnly &&
      ts.isExternalModuleReference(statement.moduleReference) &&
      nodeModule(statement.moduleReference.expression)
    )
      namespaces.add(statement.name.text);
    if (!ts.isImportDeclaration(statement) || !nodeModule(statement.moduleSpecifier)) continue;
    const clause = statement.importClause;
    if (!clause || clause.isTypeOnly) continue;
    if (clause.name) namespaces.add(clause.name.text);
    if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings))
      namespaces.add(clause.namedBindings.name.text);
  }
  function modules(value: ts.Expression) {
    const node = unwrap(value);
    if (ts.isIdentifier(node)) return namespaces.has(node.text);
    if (ts.isAwaitExpression(node)) return modules(node.expression);
    return (
      ts.isCallExpression(node) &&
      (identifier(node.expression, 'require') ||
        node.expression.kind === ts.SyntaxKind.ImportKeyword) &&
      nodeModule(node.arguments[0])
    );
  }
  return (node: ts.Node) => {
    if (ts.isIdentifier(node) && node.text === 'require') return indirectRequire(node);
    if (ts.isImportSpecifier(node) && !node.isTypeOnly && !node.parent.parent.isTypeOnly)
      return (
        (node.propertyName ?? node.name).text === 'createRequire' &&
        nodeModule(node.parent.parent.parent.moduleSpecifier)
      );
    if (ts.isVariableDeclaration(node) && node.initializer) {
      if (ts.isIdentifier(node.name) && modules(node.initializer)) namespaces.add(node.name.text);
      if (ts.isObjectBindingPattern(node.name)) {
        const key = identifier(node.initializer, 'module')
          ? 'require'
          : modules(node.initializer)
            ? 'createRequire'
            : undefined;
        return (
          !!key &&
          node.name.elements.some((element) => {
            const name = element.propertyName ?? element.name;
            return (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) && name.text === key;
          })
        );
      }
    }
    if (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node)) return false;
    const value = unwrap(node.expression);
    const key = ts.isPropertyAccessExpression(node)
      ? node.name.text
      : ts.isStringLiteralLike(node.argumentExpression)
        ? node.argumentExpression.text
        : undefined;
    return (
      (identifier(value, 'module') &&
        (key === 'require' ||
          (!key && ts.isCallExpression(node.parent) && node.parent.expression === node))) ||
      (identifier(value, 'require') &&
        (!key || ['resolve', 'bind', 'call', 'apply'].includes(key))) ||
      (ts.isMetaProperty(value) && !!key?.startsWith('glob')) ||
      (key === 'createRequire' && modules(value))
    );
  };
}
