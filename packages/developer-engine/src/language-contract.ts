import type {
  ExtensionDiagnostic,
  ExtensionLocation,
  ExtensionManifest,
  ExtensionRequest,
  ExtensionResponse,
  ExtensionResult,
} from './extension.js';

export const languageAnalysisVersion = 1 as const;

export interface LanguageSource {
  kind: 'language-source';
  version: 1;
  language: string;
  file: string;
  sourceRevision: string;
  source: string;
}

export interface LanguageSymbol {
  name: string;
  kind: 'type' | 'function' | 'value';
  location: ExtensionLocation;
}

export interface LanguageImport {
  target: string;
  symbol?: string;
  location: ExtensionLocation;
}

export interface LanguageFacts {
  kind: 'language-facts';
  version: 1;
  file: string;
  sourceRevision: string;
  owner: string;
  framework?: string;
  symbols: readonly LanguageSymbol[];
  imports: readonly LanguageImport[];
  unsupported: readonly { code: string; location: ExtensionLocation }[];
}

export interface LanguageRule {
  framework: string;
  maxLines?: number;
  ownerKinds?: readonly LanguageOwnerKind[];
}

export type LanguageOwnerKind =
  'outside' | 'feature' | 'slot' | 'part' | 'shared-ui' | 'shared-widget' | 'shared-capability';

export interface LanguageProvider {
  manifest: ExtensionManifest;
  implementationRevision: string;
  language: string;
  suffixes: readonly string[];
  inspect: (
    request: ExtensionRequest,
  ) => ExtensionResponse | ExtensionResult | Promise<ExtensionResponse | ExtensionResult>;
}

export interface LanguageAnalysisOptions {
  project: string;
  roots: readonly string[];
  providers: readonly LanguageProvider[];
  maxLines?: number;
  rules?: readonly LanguageRule[];
  mode?: 'incremental' | 'full';
  authorize(operation: {
    project: string;
    file: string;
    extension: string;
  }): boolean | Promise<boolean>;
}

interface LanguageLocation {
  file: string;
  line: number;
  column: number;
  start?: number;
  end?: number;
}

export interface LanguageProjectGraph {
  revision: string;
  withheld?: number;
  nodes: {
    id: string;
    kind: string;
    label: string;
    location: LanguageLocation;
    app?: string;
    resource?: string;
  }[];
  edges: {
    from: string;
    to: string;
    reason: string;
    location: LanguageLocation;
    provenance?: 'observed' | 'reviewed';
  }[];
}

export interface LanguageAnalysisReport {
  version: 1;
  revision: string;
  status: 'checked' | 'incomplete' | 'failed';
  graph: LanguageProjectGraph;
  native: { checkedFiles: number; diagnostics: readonly unknown[] } | null;
  diagnostics: readonly ExtensionDiagnostic[];
  files: readonly {
    file: string;
    language: string;
    owner: string;
    framework?: string;
    status: 'checked' | 'unsupported' | 'invalid' | 'failed' | 'stale';
  }[];
  withheld: number;
  inspectedFiles: number;
  reusedFiles: number;
}

export const languageFileLimit: number = 128 * 1024;
const slug = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z][a-z0-9-]{0,63}$/u.test(value);
const portable = (value: string) =>
  value.length <= 384 &&
  value
    .split('/')
    .every(
      (part) =>
        /^[a-zA-Z0-9_@+-][a-zA-Z0-9_@.+-]{0,127}$/u.test(part) &&
        !part.endsWith('.') &&
        !['node_modules', '.git'].includes(part.toLowerCase()),
    );

export function readLanguageSource(request: ExtensionRequest): LanguageSource {
  const value = request.input as Partial<LanguageSource> | undefined;
  if (
    request.capability !== 'analyze' ||
    value?.kind !== 'language-source' ||
    value.version !== languageAnalysisVersion ||
    !slug(value.language) ||
    typeof value.file !== 'string' ||
    !portable(value.file) ||
    !/^[a-f0-9]{64}$/u.test(value.sourceRevision ?? '') ||
    value.sourceRevision !== request.project.revision ||
    typeof value.source !== 'string' ||
    Buffer.byteLength(value.source) > languageFileLimit ||
    Object.keys(value).some(
      (key) => !['kind', 'version', 'language', 'file', 'sourceRevision', 'source'].includes(key),
    )
  )
    throw new Error('Invalid source-analysis request.');
  return value as LanguageSource;
}
