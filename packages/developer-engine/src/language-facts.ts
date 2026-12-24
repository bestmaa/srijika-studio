import { checkKeys, object } from './extension-validation.js';
import type { ExtensionDiagnostic, ExtensionLocation, ExtensionResult } from './extension.js';
import type { LanguageSource } from './language-contract.js';
import type { ImpactLocation } from './backend/impact.js';

export const languageSlug = /^[a-z][a-z0-9-]{0,63}$/u;
export const languageSymbol = /^[A-Za-z_$][\w$-]{0,95}$/u;
export function languagePath(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    path.length <= 384 &&
    path
      .split('/')
      .every(
        (item) =>
          /^[a-zA-Z0-9_@+-][a-zA-Z0-9_@.+-]{0,127}$/u.test(item) &&
          !item.endsWith('.') &&
          item.toLowerCase() !== 'node_modules',
      )
  );
}

function invalid(message = 'Malformed language facts.'): never {
  throw new Error(message);
}

export function sourceLines(source: string) {
  const lines = source.split(/\r\n|[\r\n\u2028\u2029]/u);
  let offset = 0;
  const offsets = [offset];
  for (const matched of source.matchAll(/\r\n|[\r\n\u2028\u2029]/gu)) {
    offset = matched.index + matched[0].length;
    offsets.push(offset);
  }
  return { lines, offsets, count: lines.length - Number(lines.at(-1) === '') };
}

export function loadLanguageFacts(result: ExtensionResult, input: LanguageSource) {
  if (result.graph) return invalid('Language facts must use the language analysis output.');
  const { lines, offsets, count } = sourceLines(input.source);
  function location(value: unknown, token?: string): ImpactLocation {
    const row = object(value);
    checkKeys(row, ['file', 'line', 'column', 'endLine', 'endColumn']);
    const bounded = (line: unknown, column: unknown): number => {
      if (
        typeof line !== 'number' ||
        typeof column !== 'number' ||
        !Number.isSafeInteger(line) ||
        !Number.isSafeInteger(column) ||
        line < 1 ||
        column < 1 ||
        lines[line - 1] === undefined ||
        column > lines[line - 1]!.length + 1
      )
        return invalid('Language fact location does not match the reviewed source.');
      return offsets[line - 1]! + column - 1;
    };
    if (row['file'] !== input.file) return invalid('Language facts cannot locate other files.');
    const { line, column, endLine, endColumn } = row;
    const start = bounded(line, column);
    const end =
      endLine === undefined && endColumn === undefined ? start : bounded(endLine, endColumn);
    if (end < start || (token !== undefined && input.source.slice(start, end) !== token))
      return invalid('Language fact span does not match the reviewed source.');
    return { file: input.file, line: line as number, column: column as number, start, end };
  }
  const diagnostics: ExtensionDiagnostic[] = (result.diagnostics ?? []).map((item) => ({
    ...item,
    location: item.location
      ? safeDiagnostic(item.location)
      : { file: input.file, line: 1, column: 1 },
  }));
  function safeDiagnostic(item: ExtensionLocation) {
    location(item);
    return item;
  }
  if (result.status !== 'ok') return { diagnostics, count, status: result.status };
  const value = object(result.output);
  checkKeys(value, [
    'kind',
    'version',
    'file',
    'sourceRevision',
    'owner',
    'framework',
    'symbols',
    'imports',
    'unsupported',
  ]);
  const { kind, version, file, sourceRevision, owner, framework, symbols, imports, unsupported } =
    value;
  if (
    kind !== 'language-facts' ||
    version !== 1 ||
    file !== input.file ||
    typeof owner !== 'string' ||
    owner.length > 384 ||
    (framework !== undefined && (typeof framework !== 'string' || !languageSlug.test(framework))) ||
    !Array.isArray(symbols) ||
    symbols.length > 128 ||
    !Array.isArray(imports) ||
    imports.length > 128 ||
    !Array.isArray(unsupported) ||
    unsupported.length > 32
  )
    return invalid();
  if (sourceRevision !== input.sourceRevision)
    return { diagnostics: [], count, status: 'stale' as const };
  const seen = new Set<string>();
  const names = symbols.map((value: unknown) => {
    const symbol = object(value);
    checkKeys(symbol, ['name', 'kind', 'location']);
    const { name, kind } = symbol;
    if (
      typeof name !== 'string' ||
      !languageSymbol.test(name) ||
      seen.has(name) ||
      (kind !== 'type' && kind !== 'function' && kind !== 'value')
    )
      return invalid();
    seen.add(name);
    return { name, kind, location: location(symbol['location'], name) };
  });
  const edges = imports.map((value: unknown) => {
    const item = object(value);
    checkKeys(item, ['target', 'symbol', 'location']);
    const { target, symbol } = item;
    if (
      !languagePath(target) ||
      (symbol !== undefined && (typeof symbol !== 'string' || !languageSymbol.test(symbol)))
    )
      return invalid();
    return { target, ...(symbol && { symbol }), location: location(item['location'], target) };
  });
  const gaps = unsupported.map((value: unknown) => {
    const item = object(value);
    checkKeys(item, ['code', 'location']);
    if (typeof item['code'] !== 'string' || !languageSlug.test(item['code'])) return invalid();
    return { code: item['code'], location: location(item['location']) };
  });
  return { status: 'ok' as const, owner, framework, names, edges, gaps, diagnostics, count };
}
