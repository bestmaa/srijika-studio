import { create } from 'zustand';

import type { UiDocument } from '@srijika/contracts';
import {
  compileSrijikaTsx,
  srijikaTypeOnlyModuleSpecifiers,
  type SrijikaDiagnostic,
  type SrijikaComponentContractEntry,
  type SrijikaQuickFix,
  type SrijikaSourceEdit,
  type SrijikaSourceMap,
  type SrijikaResolvedTypeModule,
  type CompileSrijikaTsxOptions,
  type SrijikaFrameworkCompileMetadata,
} from '@srijika/tsx-compiler';

import type { CodeProjectArchitectureAnalysis } from '../lib/architecture-diagnostics';
import { useStudioStore } from './studio-store';

export type CodeProjectCompileStatus = 'valid' | 'invalid';

export interface LoadCodeProjectSourceInput {
  fileName: string;
  source: string;
  sourcePath?: string | null;
  diskHash?: string | null;
}

export interface MarkCodeProjectSourceSavedInput {
  sourcePath?: string | null;
  diskHash?: string | null;
}

export interface CompileCodeProjectSourceInput {
  fileName: string;
  source: string;
  sourcePath?: string | null;
  lastValidDocument?: UiDocument | null;
  lastValidComponentContract?: readonly SrijikaComponentContractEntry[];
  lastValidFramework?: SrijikaFrameworkCompileMetadata;
  resolvedTypeModules?: readonly SrijikaResolvedTypeModule[];
  projectComponents?: CompileSrijikaTsxOptions['projectComponents'];
  libraries?: CompileSrijikaTsxOptions['libraries'];
  libraryAliases?: CompileSrijikaTsxOptions['libraryAliases'];
}

export interface CompileCodeProjectSourceResult {
  compileStatus: CodeProjectCompileStatus;
  diagnostics: readonly SrijikaDiagnostic[];
  sourceMap: SrijikaSourceMap;
  lastValidDocument: UiDocument | null;
  componentContract: readonly SrijikaComponentContractEntry[];
  framework: SrijikaFrameworkCompileMetadata;
  previewStale: boolean;
}

export interface CodeProjectState {
  hasLoadedSource: boolean;
  fileName: string;
  sourcePath: string | null;
  source: string;
  diskHash: string | null;
  dirty: boolean;
  compileStatus: CodeProjectCompileStatus;
  diagnostics: readonly SrijikaDiagnostic[];
  sourceMap: SrijikaSourceMap | null;
  lastValidDocument: UiDocument | null;
  componentContract: readonly SrijikaComponentContractEntry[];
  framework: SrijikaFrameworkCompileMetadata;
  previewStale: boolean;
  selectedDiagnosticIndex: number | null;
  architectureDiagnostics: CodeProjectArchitectureAnalysis['diagnostics'];
  architectureRecommendations: CodeProjectArchitectureAnalysis['recommendations'];
  architectureCheckedFileCount: number;
  selectedArchitectureDiagnosticIndex: number | null;
  resolvedTypeModules: readonly SrijikaResolvedTypeModule[];
  projectComponents: NonNullable<CompileSrijikaTsxOptions['projectComponents']>;
  libraries: CompileSrijikaTsxOptions['libraries'];
  libraryAliases: CompileSrijikaTsxOptions['libraryAliases'];
  loadSource: (input: LoadCodeProjectSourceInput) => void;
  clearSource: () => void;
  updateSource: (source: string) => void;
  markSaved: (input?: MarkCodeProjectSourceSavedInput) => void;
  selectDiagnostic: (index: number | null) => void;
  setArchitectureAnalysis: (analysis: CodeProjectArchitectureAnalysis) => void;
  clearArchitectureAnalysis: () => void;
  selectArchitectureDiagnostic: (index: number | null) => void;
  setResolvedTypeModules: (modules: readonly SrijikaResolvedTypeModule[]) => void;
  setProjectComponents: (
    components: NonNullable<CompileSrijikaTsxOptions['projectComponents']>,
    libraries?: CompileSrijikaTsxOptions['libraries'],
    libraryAliases?: CompileSrijikaTsxOptions['libraryAliases'],
  ) => void;
  applyQuickFix: (fix: SrijikaQuickFix) => boolean;
}

export const DEFAULT_CODE_PROJECT_FILE_NAME = 'Welcome.ui.tsx';

export const DEFAULT_CODE_PROJECT_SOURCE = `export function Welcome() {
  return (
    <main className="srijika-welcome">
      <section>
        <p>Srijika Studio</p>
        <h1>Start with a Srijika project</h1>
        <p>Create a project folder or open an existing project to build and switch UI sources.</p>
      </section>
    </main>
  );
}
`;

const EMPTY_FRAMEWORK_METADATA: SrijikaFrameworkCompileMetadata = Object.freeze({
  boundary: 'server',
  directives: Object.freeze([]),
  primitives: Object.freeze([]),
});

function compilerFileName(fileName: string, sourcePath: string | null | undefined): string {
  return sourcePath?.trim() || fileName;
}

function sourceIdentity(fileName: string, sourcePath: string | null | undefined): string {
  const normalizedPath = sourcePath?.trim();
  return normalizedPath ? `path:${normalizedPath}` : `file:${fileName.trim()}`;
}

function normalizeModulePath(value: string): string {
  const prefix = value.startsWith('/') ? '/' : '';
  const parts: string[] = [];
  for (const segment of value.replaceAll('\\', '/').split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') parts.pop();
    else parts.push(segment);
  }
  return `${prefix}${parts.join('/')}`;
}

export function resolvedCodeProjectTypeModules(input: {
  fileName: string;
  source: string;
  uiSuffix: string;
  typesSuffix: string;
  sourceByFileName: ReadonlyMap<string, { source: string; hash?: string }>;
}): readonly SrijikaResolvedTypeModule[] {
  if (!input.fileName.toLowerCase().endsWith(input.uiSuffix.toLowerCase())) return [];
  const expected = `${input.fileName.slice(0, -input.uiSuffix.length)}${input.typesSuffix}`;
  const slash = input.fileName.replaceAll('\\', '/').lastIndexOf('/');
  const directory = slash >= 0 ? input.fileName.slice(0, slash) : '.';
  const sourceByPath = new Map(
    [...input.sourceByFileName.entries()].map(([path, value]) => [
      normalizeModulePath(path),
      value,
    ]),
  );
  return srijikaTypeOnlyModuleSpecifiers(input.source).flatMap((specifier) => {
    const unresolved = normalizeModulePath(`${directory}/${specifier}`);
    const candidate = /\.(?:ts|tsx)$/i.test(unresolved) ? unresolved : `${unresolved}.ts`;
    if (candidate.toLowerCase() !== normalizeModulePath(expected).toLowerCase()) return [];
    const module = sourceByPath.get(candidate);
    if (!module) return [];
    return [
      {
        specifier,
        fileName: candidate,
        source: module.source,
        ...(module.hash ? { hash: module.hash } : {}),
      },
    ];
  });
}

function hasErrors(diagnostics: readonly SrijikaDiagnostic[]): boolean {
  return diagnostics.some((diagnostic) => diagnostic.severity === 'error');
}

/**
 * Compile the mutable TSX source and, only when it is valid, publish its
 * derived UiDocument through the existing Studio loading boundary.
 */
export function compileCodeProjectSource(
  input: CompileCodeProjectSourceInput,
): CompileCodeProjectSourceResult {
  const studio = useStudioStore.getState();
  const previouslySelectedNodeId = studio.selectedNodeId;
  const result = compileSrijikaTsx(
    compilerFileName(input.fileName, input.sourcePath),
    input.source,
    {
      documentId: studio.selectedPageId,
      documentKind: 'page',
      revision: studio.document.revision + 1,
      ...(input.resolvedTypeModules ? { resolvedTypeModules: input.resolvedTypeModules } : {}),
      ...(input.projectComponents ? { projectComponents: input.projectComponents } : {}),
      ...(input.libraries ? { libraries: input.libraries } : {}),
      ...(input.libraryAliases ? { libraryAliases: input.libraryAliases } : {}),
    },
  );
  const previousDocument = input.lastValidDocument ?? null;
  const previousContract = input.lastValidComponentContract ?? [];
  const previousFramework = input.lastValidFramework ?? EMPTY_FRAMEWORK_METADATA;

  if (!result.document || hasErrors(result.diagnostics)) {
    return {
      compileStatus: 'invalid',
      diagnostics: result.diagnostics,
      sourceMap: result.sourceMap,
      lastValidDocument: previousDocument,
      componentContract: previousContract,
      framework: previousFramework,
      previewStale: true,
    };
  }

  if (!studio.loadDocument(result.document)) {
    const notice = useStudioStore.getState().notice;
    const publishDiagnostic: SrijikaDiagnostic = {
      code: 'SRIJIKA2004',
      severity: 'error',
      message:
        notice?.kind === 'error'
          ? notice.message
          : 'The compiled TSX could not be published to the Srijika preview.',
      fileName: compilerFileName(input.fileName, input.sourcePath),
      span: result.sourceMap.component ?? { start: 0, end: 0, line: 1, column: 1 },
    };
    return {
      compileStatus: 'invalid',
      diagnostics: [...result.diagnostics, publishDiagnostic],
      sourceMap: result.sourceMap,
      lastValidDocument: previousDocument,
      componentContract: previousContract,
      framework: previousFramework,
      previewStale: true,
    };
  }

  if (
    input.lastValidDocument?.nodes[previouslySelectedNodeId] &&
    useStudioStore.getState().document.nodes[previouslySelectedNodeId]
  ) {
    useStudioStore.getState().selectNode(previouslySelectedNodeId);
  }

  return {
    compileStatus: 'valid',
    diagnostics: result.diagnostics,
    sourceMap: result.sourceMap,
    lastValidDocument: useStudioStore.getState().document,
    componentContract: result.componentContract,
    framework: result.framework,
    previewStale: false,
  };
}

function applySourceEdits(source: string, edits: readonly SrijikaSourceEdit[]): string | null {
  if (edits.length === 0) return null;

  const ordered = edits
    .map((edit, index) => ({ edit, index }))
    .sort(
      (left, right) =>
        right.edit.start - left.edit.start ||
        right.edit.end - left.edit.end ||
        right.index - left.index,
    );

  let nextBoundary = source.length;
  let previousStart: number | null = null;
  for (const { edit } of ordered) {
    if (
      !Number.isSafeInteger(edit.start) ||
      !Number.isSafeInteger(edit.end) ||
      edit.start < 0 ||
      edit.end < edit.start ||
      edit.end > source.length ||
      edit.end > nextBoundary ||
      edit.start === previousStart
    ) {
      return null;
    }
    nextBoundary = edit.start;
    previousStart = edit.start;
  }

  let updated = source;
  for (const { edit } of ordered) {
    updated = `${updated.slice(0, edit.start)}${edit.newText}${updated.slice(edit.end)}`;
  }
  return updated;
}

export const useCodeProjectStore = create<CodeProjectState>((set, get) => ({
  hasLoadedSource: false,
  fileName: DEFAULT_CODE_PROJECT_FILE_NAME,
  sourcePath: null,
  source: DEFAULT_CODE_PROJECT_SOURCE,
  diskHash: null,
  dirty: false,
  compileStatus: 'invalid',
  diagnostics: [],
  sourceMap: null,
  lastValidDocument: null,
  componentContract: [],
  framework: EMPTY_FRAMEWORK_METADATA,
  previewStale: false,
  selectedDiagnosticIndex: null,
  architectureDiagnostics: [],
  architectureRecommendations: [],
  architectureCheckedFileCount: 0,
  selectedArchitectureDiagnosticIndex: null,
  resolvedTypeModules: [],
  projectComponents: [],
  libraries: undefined,
  libraryAliases: undefined,

  loadSource: (input) => {
    const current = get();
    const sourcePath = input.sourcePath ?? null;
    const isSameSource =
      sourceIdentity(input.fileName, sourcePath) ===
      sourceIdentity(current.fileName, current.sourcePath);
    const compilation = compileCodeProjectSource({
      fileName: input.fileName,
      source: input.source,
      sourcePath,
      lastValidDocument: isSameSource ? current.lastValidDocument : null,
      lastValidComponentContract: isSameSource ? current.componentContract : [],
      lastValidFramework: isSameSource ? current.framework : EMPTY_FRAMEWORK_METADATA,
      resolvedTypeModules: isSameSource ? current.resolvedTypeModules : [],
      projectComponents: current.projectComponents,
      libraries: current.libraries,
      libraryAliases: current.libraryAliases,
    });
    set({
      hasLoadedSource: true,
      fileName: input.fileName,
      sourcePath,
      source: input.source,
      diskHash: input.diskHash ?? null,
      dirty: false,
      ...compilation,
      selectedDiagnosticIndex: null,
    });
  },

  clearSource: () =>
    set({
      hasLoadedSource: false,
      fileName: DEFAULT_CODE_PROJECT_FILE_NAME,
      sourcePath: null,
      source: DEFAULT_CODE_PROJECT_SOURCE,
      diskHash: null,
      dirty: false,
      compileStatus: 'invalid',
      diagnostics: [],
      sourceMap: null,
      lastValidDocument: null,
      componentContract: [],
      framework: EMPTY_FRAMEWORK_METADATA,
      previewStale: false,
      selectedDiagnosticIndex: null,
      architectureDiagnostics: [],
      architectureRecommendations: [],
      architectureCheckedFileCount: 0,
      selectedArchitectureDiagnosticIndex: null,
      resolvedTypeModules: [],
      projectComponents: [],
      libraries: undefined,
      libraryAliases: undefined,
    }),

  updateSource: (source) => {
    const current = get();
    if (source === current.source) return;
    const compilation = compileCodeProjectSource({
      fileName: current.fileName,
      source,
      sourcePath: current.sourcePath,
      lastValidDocument: current.lastValidDocument,
      lastValidComponentContract: current.componentContract,
      lastValidFramework: current.framework,
      resolvedTypeModules: current.resolvedTypeModules,
      projectComponents: current.projectComponents,
      libraries: current.libraries,
      libraryAliases: current.libraryAliases,
    });
    set({
      hasLoadedSource: true,
      source,
      dirty: true,
      ...compilation,
      selectedDiagnosticIndex: null,
    });
  },

  markSaved: (input = {}) =>
    set((state) => ({
      dirty: false,
      sourcePath: input.sourcePath === undefined ? state.sourcePath : input.sourcePath,
      diskHash: input.diskHash === undefined ? state.diskHash : input.diskHash,
    })),

  selectDiagnostic: (index) =>
    set((state) => ({
      selectedDiagnosticIndex:
        index !== null &&
        Number.isSafeInteger(index) &&
        index >= 0 &&
        index < state.diagnostics.length
          ? index
          : null,
      selectedArchitectureDiagnosticIndex: null,
    })),

  setResolvedTypeModules: (modules) => {
    const current = get();
    const resolvedTypeModules = Object.freeze([...modules]);
    if (!current.hasLoadedSource) {
      set({ resolvedTypeModules });
      return;
    }
    const compilation = compileCodeProjectSource({
      fileName: current.fileName,
      source: current.source,
      sourcePath: current.sourcePath,
      lastValidDocument: current.lastValidDocument,
      lastValidComponentContract: current.componentContract,
      lastValidFramework: current.framework,
      resolvedTypeModules,
      projectComponents: current.projectComponents,
      libraries: current.libraries,
      libraryAliases: current.libraryAliases,
    });
    set({ resolvedTypeModules, ...compilation, selectedDiagnosticIndex: null });
  },

  setProjectComponents: (components, libraries, libraryAliases) => {
    const current = get();
    const projectComponents = Object.freeze([...components]);
    if (!current.hasLoadedSource) {
      set({ projectComponents, libraries, libraryAliases });
      return;
    }
    const compilation = compileCodeProjectSource({
      fileName: current.fileName,
      source: current.source,
      sourcePath: current.sourcePath,
      lastValidDocument: current.lastValidDocument,
      lastValidComponentContract: current.componentContract,
      lastValidFramework: current.framework,
      resolvedTypeModules: current.resolvedTypeModules,
      projectComponents,
      libraries,
      libraryAliases,
    });
    set({
      projectComponents,
      libraries,
      libraryAliases,
      ...compilation,
      selectedDiagnosticIndex: null,
    });
  },

  setArchitectureAnalysis: (analysis) =>
    set((state) => {
      const selected =
        state.selectedArchitectureDiagnosticIndex === null
          ? null
          : (state.architectureDiagnostics[state.selectedArchitectureDiagnosticIndex] ?? null);
      const selectedArchitectureDiagnosticIndex = selected
        ? analysis.diagnostics.findIndex(
            (diagnostic) =>
              diagnostic.code === selected.code &&
              diagnostic.fileName === selected.fileName &&
              diagnostic.span.start === selected.span.start &&
              diagnostic.span.end === selected.span.end,
          )
        : -1;
      return {
        architectureDiagnostics: analysis.diagnostics,
        architectureRecommendations: analysis.recommendations,
        architectureCheckedFileCount: analysis.checkedFileCount,
        selectedArchitectureDiagnosticIndex:
          selectedArchitectureDiagnosticIndex >= 0 ? selectedArchitectureDiagnosticIndex : null,
      };
    }),

  clearArchitectureAnalysis: () =>
    set({
      architectureDiagnostics: [],
      architectureRecommendations: [],
      architectureCheckedFileCount: 0,
      selectedArchitectureDiagnosticIndex: null,
    }),

  selectArchitectureDiagnostic: (index) =>
    set((state) => ({
      selectedArchitectureDiagnosticIndex:
        index !== null &&
        Number.isSafeInteger(index) &&
        index >= 0 &&
        index < state.architectureDiagnostics.length
          ? index
          : null,
      selectedDiagnosticIndex: null,
    })),

  applyQuickFix: (fix) => {
    const state = get();
    const isCurrentFix = state.diagnostics.some((diagnostic) =>
      diagnostic.quickFixes?.includes(fix),
    );
    if (!isCurrentFix) return false;
    const updated = applySourceEdits(state.source, fix.edits);
    if (updated === null || updated === state.source) return false;
    state.updateSource(updated);
    return true;
  },
}));
