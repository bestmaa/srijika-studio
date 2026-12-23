import { defaultLineLimit } from './rules.js';
import ts from 'typescript';
import type { BackendSource, SourceFacts } from './analyzer.js';
import type { BackendDiagnostic } from './model.js';

export type NativeDeclaration = { start: number; end: number; masked?: string };

class NativeError extends Error {
  constructor(readonly diagnostic: BackendDiagnostic) {
    super(diagnostic.message);
  }
}

export function nativeError(input: BackendSource, start: number, end: number, message: string) {
  const lines = input.source.slice(0, start).split(/\r\n?|\n/u);
  return new NativeError({
    code: 'backend/declaration',
    file: input.path,
    start,
    end,
    line: lines.length,
    column: lines.at(-1)!.length + 1,
    message,
  });
}

// Check the literal grammar before building a tree. JSON.parse alone loses duplicate keys
// and cannot reliably identify the source token that caused a syntax error.
function validate(input: BackendSource, { start, end }: NativeDeclaration) {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    ts.LanguageVariant.Standard,
    input.source.slice(start, end),
  );
  function next() {
    while (
      scanner.scan() !== ts.SyntaxKind.EndOfFileToken &&
      /^[ \t\r\n]+$/u.test(scanner.getTokenText())
    ) {
      // Only JSON whitespace is trivia. Comments must remain visible.
    }
    return scanner.getTokenText();
  }
  function fail(): never {
    throw nativeError(
      input,
      start + scanner.getTokenStart(),
      start + scanner.getTokenEnd(),
      'Expected strict JSON with literal objects, quoted strings and booleans.',
    );
  }
  function quoted(token: string) {
    if (!token.startsWith('"')) fail();
    try {
      JSON.parse(token);
    } catch {
      fail();
    }
  }
  function object(depth: number) {
    if (depth > 8) fail();
    let key = next();
    if (key === '}') return;
    while (true) {
      quoted(key);
      if (next() !== ':') fail();
      const value = next();
      if (value === '{') object(depth + 1);
      else if (value !== 'true' && value !== 'false') quoted(value);
      const delimiter = next();
      if (delimiter === '}') return;
      if (delimiter !== ',') fail();
      key = next();
    }
  }
  if (next() !== '{') fail();
  object(1);
  if (next()) fail();
}

export function nativeFacts(
  input: BackendSource,
  read: (input: BackendSource) => NativeDeclaration,
  maxLines = defaultLineLimit,
): SourceFacts<ts.SourceFile> {
  const { path: file, source } = input;
  const diagnostics: BackendDiagnostic[] = [];
  let text = '';
  let counted = source;
  try {
    const literal = read(input);
    counted = literal.masked ?? source;
    validate(input, literal);
    // Preserve line starts and UTF-16 offsets for the common declaration validator.
    text =
      source.slice(0, literal.start).replace(/[^\r\n]/g, ' ') +
      source.slice(literal.start, literal.end);
  } catch (error) {
    if (!(error instanceof NativeError)) throw error;
    diagnostics.push(error.diagnostic);
  }
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JSON);
  const location = { file, line: 1, column: 1, start: 0, end: source.length };
  const meaningfulLines = [];
  let line = 0;
  for (const match of counted.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/gu)) {
    line++;
    if (/\S/u.test(match[0]))
      meaningfulLines.push({
        file,
        line,
        column: 1,
        start: match.index,
        end: match.index + match[0].length,
      });
    if (meaningfulLines.length > maxLines) break;
  }
  return { tree, location, meaningfulLines, diagnostics, imports: [] };
}
