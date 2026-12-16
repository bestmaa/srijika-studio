import type { BackendDiagnostic, SourceLocation } from './model.js';

export interface BackendSource {
  path: string;
  source: string;
}

export type ImportTarget =
  | { kind: 'external' }
  | { kind: 'local'; path: string }
  | { kind: 'unresolved' | 'ambiguous'; candidates: readonly string[] };

export interface BackendImport {
  specifier: string | null;
  location: SourceLocation;
  typeOnly: boolean;
  target: ImportTarget;
}

export interface SourceFacts<T> {
  tree: T;
  location: SourceLocation;
  meaningfulLines: readonly SourceLocation[];
  imports: readonly BackendImport[];
  diagnostics: readonly BackendDiagnostic[];
}

export interface BackendAnalyzer<T> {
  language: string;
  publicEntries: readonly string[];
  analyze(input: BackendSource, paths: ReadonlySet<string>): SourceFacts<T>;
}
