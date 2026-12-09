import { posix } from 'node:path';
import ts from 'typescript';
import type { SourceLocation } from './model.js';

export function location(node: ts.Node): SourceLocation {
  const source = node.getSourceFile();
  const start = node.getStart(source);
  const { line, character } = source.getLineAndCharacterOfPosition(start);
  return {
    file: source.fileName,
    start,
    end: node.getEnd(),
    line: line + 1,
    column: character + 1,
  };
}

export class DeclarationError extends Error {
  constructor(
    readonly node: ts.Node,
    message: string,
  ) {
    super(message);
  }
}

export function unwrap(node: ts.Expression): ts.Expression {
  if (ts.isParenthesizedExpression(node)) return unwrap(node.expression);
  if (ts.isAsExpression(node) && node.type.getText() === 'const') return unwrap(node.expression);
  return node;
}

export function objectMembers(node: ts.Expression, spreads?: ReadonlyMap<string, ts.Expression>) {
  const result = new Map<string, ts.Expression>();
  function append(expression: ts.Expression, imports?: ReadonlyMap<string, ts.Expression>) {
    const value = unwrap(expression);
    if (!ts.isObjectLiteralExpression(value))
      throw new DeclarationError(value, 'Expected a literal object.');
    for (const property of value.properties) {
      if (ts.isSpreadAssignment(property) && ts.isIdentifier(property.expression)) {
        const fields = imports?.get(property.expression.text);
        if (!fields)
          throw new DeclarationError(property, 'Expected an imported owner-local field group.');
        append(fields);
        continue;
      }
      if (
        !ts.isPropertyAssignment(property) ||
        !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
      ) {
        throw new DeclarationError(property, 'Use named literal properties.');
      }
      const key = property.name.text;
      if (result.has(key) || ['constructor', 'prototype', '__proto__'].includes(key)) {
        throw new DeclarationError(property.name, 'Duplicate or reserved property ' + key + '.');
      }
      result.set(key, unwrap(property.initializer));
    }
  }
  append(node, spreads);
  return result;
}

function defaultValue(source: ts.SourceFile): ts.Expression {
  const exports = source.statements.filter(ts.isExportAssignment);
  if (exports.length !== 1 || exports[0]?.isExportEquals) {
    throw new DeclarationError(source, 'Expected exactly one default export.');
  }
  for (const statement of source.statements) {
    if (!ts.isExportAssignment(statement) && !ts.isImportDeclaration(statement)) {
      throw new DeclarationError(
        statement,
        'Resource declarations accept imports and one literal default export.',
      );
    }
  }
  return unwrap(exports[0]!.expression);
}

export function resourceDeclaration(
  source: ts.SourceFile,
  files: ReadonlyMap<string, ts.SourceFile>,
) {
  const imports = new Map<string, ts.Expression>();
  for (const stmt of source.statements.filter(ts.isImportDeclaration)) {
    const local = stmt.importClause?.name;
    const spec = stmt.moduleSpecifier;
    if (
      !local ||
      stmt.importClause?.namedBindings ||
      stmt.importClause?.isTypeOnly ||
      !ts.isStringLiteral(spec) ||
      !/^\.\/fields\/[a-z][a-z0-9-]*\.fields(?:\.js|\.ts)?$/u.test(spec.text)
    ) {
      throw new DeclarationError(
        stmt,
        'Use a default import from an owner-local fields directory.',
      );
    }
    const target = posix.join(
      posix.dirname(source.fileName),
      spec.text.replace(/\.(js|ts)$/u, '') + '.ts',
    );
    const group = files.get(target);
    if (!group || imports.has(local.text))
      throw new DeclarationError(stmt, 'Missing or duplicate field group.');
    if (group.statements.some(ts.isImportDeclaration))
      throw new DeclarationError(group, 'Field groups must contain literal fields.');
    imports.set(local.text, defaultValue(group));
  }
  return { root: defaultValue(source), imports };
}
