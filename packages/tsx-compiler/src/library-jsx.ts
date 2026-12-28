import {
  classifySrijikaPayloadServerModule,
  isSrijikaLibrarySpecifier,
} from '@srijika/architecture-rules';
import typescript from 'typescript';

import type { CompileSrijikaTsxOptions } from './types';

interface ImportedComponent {
  moduleSpecifier: string;
  declaration: typescript.ImportDeclaration;
  /** A namespace needs the member name at its point of use. */
  exportName: string | null;
}

type LibraryImports = ReadonlyMap<string, ImportedComponent | null>;

// This compiler also runs inside the browser preview, without a Node module loader.
const reservedPackages = new Set(
  (
    'react react-dom next server-only client-only src @app @src ' +
    'assert async_hooks buffer child_process cluster console constants crypto dgram diagnostics_channel dns domain events fs http http2 https inspector module net os path perf_hooks process punycode querystring readline repl sqlite stream string_decoder sys test timers tls trace_events tty url util v8 vm wasi worker_threads zlib'
  ).split(' '),
);

function canPreview(specifier: string, options: CompileSrijikaTsxOptions): boolean {
  if (!isSrijikaLibrarySpecifier(specifier) || classifySrijikaPayloadServerModule(specifier))
    return false;
  if (reservedPackages.has(specifier.split('/')[0] ?? '')) return false;
  if (
    /\.(?:css|scss|sass|less|styl|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|eot|mp3|wav|ogg|mp4|webm|json|wasm)$/iu.test(
      specifier,
    )
  )
    return false;
  if (options.projectComponents?.some((component) => component.moduleSpecifier === specifier))
    return false;
  return !Object.keys(options.libraryAliases ?? {}).some((prefix) =>
    prefix.endsWith('/') ? specifier.startsWith(prefix) : specifier === prefix,
  );
}

export function readLibraryImports(
  source: typescript.SourceFile,
  options: CompileSrijikaTsxOptions,
): LibraryImports {
  const imports = new Map<string, ImportedComponent | null>();
  const occupied = new Set<string>();
  function claim(name: string, binding?: ImportedComponent) {
    if (occupied.has(name)) {
      if (binding || imports.has(name)) imports.set(name, null);
    } else if (binding) imports.set(name, binding);
    occupied.add(name);
  }
  function claimBinding(name: typescript.BindingName) {
    if (typescript.isIdentifier(name)) return claim(name.text);
    for (const element of name.elements) {
      if (typescript.isBindingElement(element)) claimBinding(element.name);
    }
  }
  for (const statement of source.statements) {
    if (typescript.isVariableStatement(statement)) {
      for (const entry of statement.declarationList.declarations) claimBinding(entry.name);
    }
    if (
      typescript.isClassDeclaration(statement) ||
      typescript.isFunctionDeclaration(statement) ||
      typescript.isEnumDeclaration(statement) ||
      typescript.isImportEqualsDeclaration(statement)
    ) {
      if (statement.name) claim(statement.name.text);
    }
    if (
      !typescript.isImportDeclaration(statement) ||
      !typescript.isStringLiteral(statement.moduleSpecifier)
    )
      continue;
    const clause = statement.importClause;
    if (!clause) continue;
    const moduleSpecifier = statement.moduleSpecifier.text;
    const valid = !clause.isTypeOnly && canPreview(moduleSpecifier, options);
    const remember = (name: string, exportName: string | null, typeOnly = false) =>
      claim(
        name,
        valid && !typeOnly ? { declaration: statement, moduleSpecifier, exportName } : undefined,
      );
    if (clause.name) remember(clause.name.text, 'default');
    const bindings = clause.namedBindings;
    if (!bindings) continue;
    if (typescript.isNamespaceImport(bindings)) {
      remember(bindings.name.text, null);
      continue;
    }
    for (const entry of bindings.elements) {
      remember(entry.name.text, (entry.propertyName ?? entry.name).text, entry.isTypeOnly);
    }
  }
  return imports;
}

export function libraryTag(
  tag: typescript.JsxTagNameExpression,
  imports: LibraryImports,
  propsName: string | null,
  { libraries }: CompileSrijikaTsxOptions,
) {
  const base = typescript.isPropertyAccessExpression(tag) ? tag.expression : tag;
  if (!typescript.isIdentifier(base) || base.text === propsName) return;
  const imported = imports.get(base.text);
  if (imported === undefined) return;
  if (imported === null)
    return { error: 'Ambiguous library binding. Use one unique static import for this component.' };
  const member = typescript.isPropertyAccessExpression(tag) ? tag.name.text : null;
  // A single member is valid only for a namespace. Named and default bindings stand alone.
  if (member && imported.exportName) return;
  const exportName = imported.exportName ?? member;
  if (!exportName || !/^[A-Z]/u.test(member ?? base.text) || !/^[$\w]+$/u.test(exportName)) return;
  const { moduleSpecifier, declaration } = imported;
  const adapter = libraries?.adapters.find(
    (item) => item.moduleSpecifier === moduleSpecifier && item.exportName === exportName,
  );
  if (libraries?.externalComponents === 'registered' && !adapter) {
    return {
      error: `Register ${moduleSpecifier}#${exportName} in libraries.adapters before using it in UI.`,
    };
  }
  if (
    libraries?.externalComponents === 'restricted' &&
    !libraries.allowedImports.includes(moduleSpecifier)
  ) {
    return {
      error: `This import is restricted. Review libraries.allowedImports for the exact module ${moduleSpecifier}.`,
    };
  }
  return { moduleSpecifier, exportName, declaration, adapter };
}

export type LibraryTag = Exclude<ReturnType<typeof libraryTag>, undefined | { error: string }>;

const unsafeLibraryAttributes = new Set([
  'constructor',
  '__proto__',
  'prototype',
  'dangerouslySetInnerHTML',
]);

/** Inspect syntax only. In particular, never copy a literal, ref, or handler into the preview. */
export function validateLibraryProps(
  attributes: typescript.JsxAttributes,
  reference: (expression: typescript.Expression) => boolean,
  reject: (message: string, node: typescript.Node) => void,
): void {
  const seen = new Set<string>();
  let remaining = 256;
  function data(node: typescript.Expression, depth: number): boolean {
    if (--remaining < 0 || depth > 8) return false;
    if (
      reference(node) ||
      typescript.isStringLiteralLike(node) ||
      typescript.isNumericLiteral(node) ||
      node.kind === typescript.SyntaxKind.TrueKeyword ||
      node.kind === typescript.SyntaxKind.FalseKeyword ||
      node.kind === typescript.SyntaxKind.NullKeyword
    )
      return true;
    if (typescript.isPrefixUnaryExpression(node))
      return (
        node.operator === typescript.SyntaxKind.MinusToken &&
        typescript.isNumericLiteral(node.operand)
      );
    if (typescript.isParenthesizedExpression(node)) return data(node.expression, depth + 1);
    if (typescript.isArrayLiteralExpression(node))
      return node.elements.every((value) => data(value, depth + 1));
    if (!typescript.isObjectLiteralExpression(node)) return false;
    return node.properties.every(
      (entry) =>
        typescript.isPropertyAssignment(entry) &&
        (typescript.isIdentifier(entry.name) || typescript.isStringLiteralLike(entry.name)) &&
        !unsafeLibraryAttributes.has(entry.name.text) &&
        data(entry.initializer, depth + 1),
    );
  }
  for (const attribute of attributes.properties) {
    if (typescript.isJsxSpreadAttribute(attribute)) {
      reject('Pass explicit library props so each binding can be checked.', attribute);
      continue;
    }
    const name = typescript.isIdentifier(attribute.name)
      ? attribute.name.text
      : attribute.name.namespace.text + ':' + attribute.name.name.text;
    if (unsafeLibraryAttributes.has(name) || seen.has(name)) {
      reject('Use unique, safe library attributes. Raw HTML is unsupported.', attribute.name);
      continue;
    }
    seen.add(name);
    const value = attribute.initializer;
    const expression =
      value && typescript.isJsxExpression(value) && !value.dotDotDotToken
        ? value.expression
        : undefined;
    if (/^on[A-Z]/u.test(name) || name === 'ref') {
      if (!expression || !reference(expression))
        reject(
          'Pass a typed callback or ref from props. Move SDK behavior to the owning Hook or Connector.',
          attribute,
        );
    } else if (
      value &&
      !typescript.isStringLiteral(value) &&
      (!expression || !data(expression, 0))
    ) {
      reject(
        'Pass bounded literal data or a typed prop. Move computed library values to the Connector.',
        attribute,
      );
    }
  }
}
