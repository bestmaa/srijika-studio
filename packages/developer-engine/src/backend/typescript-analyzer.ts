import {
  collectImportReferences,
  collectUnprovenDynamicModuleReferences,
  meaningfulSourceLines,
} from '@srijika/architecture-rules';
import ts from 'typescript';
import type { BackendAnalyzer, BackendImport } from './analyzer.js';
import { location } from './declaration.js';
import type { BackendDiagnostic, SourceLocation } from './model.js';
import { typeScriptResolver, type TypeScriptAnalysisOptions } from './typescript-resolution.js';

export { readTypeScriptOptions, type TypeScriptAnalysisOptions } from './typescript-resolution.js';

function syntaxDiagnostics(source: ts.SourceFile): BackendDiagnostic[] {
  const parsed = source as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] };
  return parsed.parseDiagnostics.map((error) => {
    const start = error.start ?? 0;
    const pos = source.getLineAndCharacterOfPosition(start);
    return {
      file: source.fileName,
      start,
      end: start + (error.length ?? 0),
      line: pos.line + 1,
      column: pos.character + 1,
      code: 'backend/syntax',
      message: ts.flattenDiagnosticMessageText(error.messageText, '\n'),
    };
  });
}

function lineSpans(source: ts.SourceFile): SourceLocation[] {
  const starts = source.getLineStarts();
  return meaningfulSourceLines(source, source).map((line) => ({
    file: source.fileName,
    start: starts[line]!,
    end: starts[line + 1] ?? source.text.length,
    line: line + 1,
    column: 1,
  }));
}

export function typescriptAnalyzer(
  options: TypeScriptAnalysisOptions = {},
): BackendAnalyzer<ts.SourceFile> {
  const resolve = typeScriptResolver(options);
  return {
    language: 'typescript',
    publicEntries: [
      'index',
      'index.ts',
      'index.js',
      'index.mts',
      'index.mjs',
      'index.cts',
      'index.cjs',
      'index.tsx',
      'index.jsx',
    ],
    analyze({ path, source }, paths) {
      const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
      const diagnostics = syntaxDiagnostics(tree);
      const facts = { tree, diagnostics, location: location(tree) };
      if (diagnostics.length) return { ...facts, meaningfulLines: [], imports: [] };
      const imports: BackendImport[] = collectImportReferences(tree).map(
        ({ node, specifier, typeOnly }) => ({
          specifier,
          typeOnly,
          location: location(node),
          target: resolve(path, specifier, paths),
        }),
      );
      for (const node of collectUnprovenDynamicModuleReferences(tree)) {
        imports.push({
          specifier: null,
          typeOnly: false,
          location: location(node),
          target: { kind: 'unresolved', candidates: [] },
        });
      }
      imports.sort((a, b) => a.location.start - b.location.start);
      return { ...facts, meaningfulLines: lineSpans(tree), imports };
    },
  };
}
