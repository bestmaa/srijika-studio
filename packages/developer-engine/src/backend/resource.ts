import { nativeReader, resourceSuffixes } from './declaration-readers.js';
import ts from 'typescript';
import { DeclarationError, location, objectMembers, resourceDeclaration } from './declaration.js';
import {
  fieldTypes,
  type BackendField,
  type BackendOperation,
  type BackendResource,
  type SourceLocation,
} from './model.js';

function required(map: Map<string, ts.Expression>, key: string, owner: ts.Node) {
  const node = map.get(key);
  if (!node) throw new DeclarationError(owner, 'Missing ' + key + '.');
  return node;
}

function literal(node: ts.Expression): string {
  if (!ts.isStringLiteral(node)) throw new DeclarationError(node, 'Expected a string literal.');
  return node.text;
}

function keys(map: Map<string, ts.Expression>, allowed: readonly string[]) {
  for (const [name, node] of map) {
    if (!allowed.includes(name)) throw new DeclarationError(node, 'Unknown property ' + name + '.');
  }
}

const flags = ['primary', 'required', 'unique', 'writable', 'private', 'filter', 'sort'] as const;

function readField(node: ts.Expression): BackendField {
  const props = objectMembers(node);
  keys(props, ['type', 'references', ...flags]);
  const typeNode = required(props, 'type', node);
  const type = fieldTypes.find((t) => t === literal(typeNode));
  if (!type) throw new DeclarationError(typeNode, 'Unknown field type.');
  const field: BackendField = { type };
  for (const flag of flags) {
    const value = props.get(flag);
    if (!value) continue;
    if (value.kind !== ts.SyntaxKind.TrueKeyword && value.kind !== ts.SyntaxKind.FalseKeyword) {
      throw new DeclarationError(value, flag + ' must be a boolean.');
    }
    field[flag] = value.kind === ts.SyntaxKind.TrueKeyword;
  }
  const reference = props.get('references');
  if (reference) field.references = literal(reference);
  if (field.primary && (field.type !== 'uuid' || field.writable || field.private)) {
    throw new DeclarationError(node, 'A primary key must be a public server-owned UUID.');
  }
  if (field.private && (field.filter || field.sort || field.writable)) {
    throw new DeclarationError(node, 'Private fields cannot be exposed through client inputs.');
  }
  return field;
}

const builtin = new Map<string, [BackendOperation['method'], string]>([
  ['list', ['GET', '']],
  ['read', ['GET', '/:id']],
  ['create', ['POST', '']],
  ['update', ['PATCH', '/:id']],
  ['delete', ['DELETE', '/:id']],
]);

export function isCustomOperation(name: string) {
  return !builtin.has(name);
}

export function operationRoute(id: string, name: string) {
  const [method, suffix] = builtin.get(name) ?? ['POST', '/:id/' + name];
  return { method, path: '/api/' + id + suffix };
}

export function readResource(
  source: ts.SourceFile,
  files: ReadonlyMap<string, ts.SourceFile>,
  locations: Record<string, SourceLocation>,
  hasRegistration = false,
): BackendResource {
  const statement = source.statements[0];
  const { root, imports } =
    nativeReader(source.fileName) && statement && ts.isExpressionStatement(statement)
      ? { root: statement.expression, imports: undefined }
      : resourceDeclaration(source, files);
  const props = objectMembers(root);
  keys(props, ['id', 'fields', 'operations']);
  const idNode = required(props, 'id', root);
  const id = literal(idNode);
  if (
    !/^[a-z][a-z0-9_]{0,62}$/u.test(id) ||
    !resourceSuffixes.some((suffix) => source.fileName === 'src/features/' + id + '/' + id + suffix)
  ) {
    throw new DeclarationError(
      idNode,
      'Resource ID must match its feature directory and filename.',
    );
  }
  if (Object.hasOwn(locations, id))
    throw new DeclarationError(
      idNode,
      'Duplicate resource owner for ' + id + '. Keep only one declaration.',
    );
  locations[id] = location(idNode);
  const fields: Record<string, BackendField> = Object.create(null) as Record<string, BackendField>;
  for (const [name, field] of objectMembers(required(props, 'fields', root), imports)) {
    if (!/^[a-z][a-z0-9_]{0,62}$/u.test(name))
      throw new DeclarationError(field, 'Invalid field name ' + name + '.');
    fields[name] = readField(field);
    locations[id + '/field/' + name] = location(field);
  }
  if (!fields['id']?.primary || Object.values(fields).filter((f) => f.primary).length !== 1) {
    throw new DeclarationError(root, 'Declare exactly one primary UUID field named id.');
  }
  const operations: Record<string, BackendOperation> = Object.create(null) as Record<
    string,
    BackendOperation
  >;
  for (const [name, node] of objectMembers(required(props, 'operations', root))) {
    if (!/^[a-z][a-z0-9-]*$/u.test(name))
      throw new DeclarationError(node, 'Invalid operation name.');
    const op = objectMembers(node);
    keys(op, isCustomOperation(name) ? ['policy', 'input'] : ['policy']);
    const policyNode = required(op, 'policy', node);
    const policy = literal(policyNode);
    if (!/^[a-z][a-z0-9-]*$/u.test(policy))
      throw new DeclarationError(policyNode, 'Expected a named policy.');
    operations[name] = { ...operationRoute(id, name), policy };
    const input = op.get('input');
    if (input) {
      const entries = objectMembers(input);
      operations[name].input = Object.fromEntries(
        [...entries].map(([key, value]) => {
          if (!/^[a-z][a-z0-9_]{0,62}$/u.test(key))
            throw new DeclarationError(value, 'Invalid action field.');
          keys(objectMembers(value), ['type', 'required']);
          return [key, readField(value)];
        }),
      );
    }
    locations[id + '/operation/' + name] = location(node);
    if (isCustomOperation(name) && !hasRegistration) {
      const expected = 'src/features/' + id + '/operations/' + name + '/' + name + '.action.ts';
      if (!files.has(expected))
        throw new DeclarationError(node, 'Missing action source ' + expected + '.');
    }
  }
  return { id, file: source.fileName, fields, operations };
}
