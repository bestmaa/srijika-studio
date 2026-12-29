import { readBackendRules, type BackendRules } from './rules.js';
import type { SrijikaSafeTextFile } from '../project-filesystem.js';
import type { BackendAnalysisIndex } from './analysis-index.js';
import { nativeFacts } from './declaration-native.js';
import { nativeReader, resourceSuffixes } from './declaration-readers.js';
import {
  BindingError,
  bindingFile,
  planBindings,
  readBindingConfig,
  type BackendTarget,
  type BindingConfig,
} from './binding-plan.js';
import { readGateways, gatewayFile, externalDependencies } from './gateway-contract.js';
import type { BackendSource } from './analyzer.js';
import { analyzeBackendSources } from './ownership.js';
import {
  readTypeScriptOptions,
  typescriptAnalyzer,
  type TypeScriptAnalysisOptions,
} from './typescript-analyzer.js';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { DeclarationError, location } from './declaration.js';
import type { BackendCompileResult, BackendModel } from './model.js';
import { readResource } from './resource.js';

export function compileBackend(
  sources: readonly BackendSource[],
  options: TypeScriptAnalysisOptions & BackendRules = {},
  config?: BindingConfig,
  index?: BackendAnalysisIndex,
  scope = '',
): BackendCompileResult {
  const typescript = typescriptAnalyzer(options);
  const analyzer: ReturnType<typeof typescriptAnalyzer> = {
    ...typescript,
    analyze(input, paths) {
      const reader = nativeReader(input.path);
      return reader
        ? nativeFacts(input, reader, options.maxMeaningfulLines)
        : typescript.analyze(input, paths);
    },
  };
  const analysis = index
    ? index.analyze(sources, analyzer, options, config, scope)
    : analyzeBackendSources(sources, analyzer, options);
  const diagnostics = analysis.diagnostics;
  const files = new Map(Array.from(analysis.files, ([path, facts]) => [path, facts.tree]));
  const model: BackendModel = {
    version: 1,
    resources: [],
    locations: Object.create(null) as BackendModel['locations'],
    dependencies: [],
  };
  for (const [path, source] of files) {
    if (!resourceSuffixes.some((suffix) => path.endsWith(suffix))) continue;
    if (nativeReader(path) && analysis.files.get(path)!.diagnostics.length) continue;
    try {
      model.resources.push(readResource(source, files, model.locations, !!config?.registration));
    } catch (error) {
      if (!(error instanceof DeclarationError)) throw error;
      diagnostics.push({
        ...location(error.node),
        code: 'backend/declaration',
        message: error.message,
      });
    }
  }
  for (const resource of model.resources) {
    for (const [name, field] of Object.entries(resource.fields)) {
      if (field.references === undefined) continue;
      const from = resource.id + '/field/' + name;
      const [id, key, extra] = field.references.split('.');
      if (id) index?.trackRelation(resource.file, id);
      const referenced = model.resources.find((r) => r.id === id)?.fields[key ?? ''];
      if (
        extra !== undefined ||
        !referenced ||
        referenced.type !== field.type ||
        !(referenced.primary || referenced.unique)
      ) {
        diagnostics.push({
          ...model.locations[from]!,
          code: 'backend/relation',
          message: 'Expected a compatible primary or unique field for ' + field.references + '.',
        });
      } else model.dependencies.push({ from, to: id + '/field/' + key });
    }
  }
  if (config && !diagnostics.length) {
    try {
      model.bindings = planBindings(model, config);
    } catch (error) {
      diagnostics.push(bindingError(error));
    }
  }
  return { model: diagnostics.length ? null : model, diagnostics };
}

function bindingError(error: unknown) {
  return {
    file: bindingFile,
    start: 0,
    end: 0,
    line: 1,
    column: 1,
    ...(error instanceof BindingError && error.location),
    code: 'backend/bindings',
    message: error instanceof Error ? error.message : 'Invalid backend bindings.',
  };
}

export async function inspectBackend(
  root: string,
  target: BackendTarget = 'typescript',
  index?: BackendAnalysisIndex,
): Promise<BackendCompileResult> {
  return (await inspectBackendProject(root, target, undefined, index)).result;
}

export async function inspectBackendProject(
  root: string,
  target: BackendTarget = 'typescript',
  proposed: ReadonlyMap<string, string> = new Map(),
  index?: BackendAnalysisIndex,
  snapshot?: Map<string, SrijikaSafeTextFile>,
  omitted?: ReadonlySet<string>,
) {
  const fs = await SrijikaProjectFileSystem.open(root);
  await fs.inspectDirectory('src/features');
  const walk = {
    maximumFiles: 2048,
    acceptFile: (name: string) => name.endsWith('.ts') || !!nativeReader(name),
  };
  async function* inputs() {
    if (!proposed.size && !omitted?.size) {
      for await (const { path, file } of fs.walkText(['src'], walk, 256 * 1024)) {
        snapshot?.set(path, file);
        yield { path, source: file.source };
      }
      return;
    }
    const files = await fs.walkFiles(['src'], walk);
    const paths = new Set([...files.map((file) => file.relativePath), ...proposed.keys()]);
    for (const removed of omitted ?? []) paths.delete(removed);
    if (paths.size > 2048) throw new Error('Too many backend sources.');
    for (const path of paths)
      yield { path, source: proposed.get(path) ?? (await fs.readText(path, 256 * 1024)).source };
  }
  const sources = [];
  let total = 0;
  for await (const { path, source } of inputs()) {
    const bytes = Buffer.byteLength(source);
    if (bytes > 256 * 1024) throw new Error('Backend source too large: ' + path);
    total += bytes;
    if (total > 16 * 1024 * 1024) throw new Error('Backend sources exceed the 16 MiB scan limit.');
    sources.push({ path, source });
  }
  let config: BindingConfig | undefined;
  try {
    config = await readBindingConfig(fs, target);
  } catch (error) {
    return { result: { model: null, diagnostics: [bindingError(error)] } };
  }
  const rules = await readBackendRules(fs);
  const result = compileBackend(
    sources,
    { ...(await readTypeScriptOptions(fs)), ...rules },
    config,
    proposed.size ? undefined : index,
    fs.root,
  );
  const analysis = index?.stats;
  if (!result.model) return { result };
  try {
    const gateways = await readGateways(fs.root, result.model);
    for (const g of gateways.values()) if (g.manifest) await externalDependencies(fs, g.manifest);
    return { result, gateways, analysis, rules };
  } catch (error) {
    return {
      result: {
        model: null,
        diagnostics: [
          {
            file: gatewayFile,
            start: 0,
            end: 0,
            line: 1,
            column: 1,
            code: 'backend/gateway',
            message: error instanceof Error ? error.message : 'Invalid gateway contract.',
          },
        ],
      },
    };
  }
}
