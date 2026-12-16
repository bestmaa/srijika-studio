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
  options: TypeScriptAnalysisOptions = {},
): BackendCompileResult {
  const analysis = analyzeBackendSources(sources, typescriptAnalyzer(options));
  const diagnostics = analysis.diagnostics;
  const files = new Map(Array.from(analysis.files, ([path, facts]) => [path, facts.tree]));
  const model: BackendModel = {
    version: 1,
    resources: [],
    locations: Object.create(null) as BackendModel['locations'],
    dependencies: [],
  };
  for (const [path, source] of files) {
    if (!path.endsWith('.resource.ts')) continue;
    try {
      model.resources.push(readResource(source, files, model.locations));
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
  return { model: diagnostics.length ? null : model, diagnostics };
}

export async function inspectBackend(root: string): Promise<BackendCompileResult> {
  return (await inspectBackendProject(root)).result;
}

export async function inspectBackendProject(root: string) {
  const fs = await SrijikaProjectFileSystem.open(root);
  await fs.inspectDirectory('src/features');
  const files = await fs.walkFiles(['src'], {
    maximumFiles: 2048,
    acceptFile: (name) => name.endsWith('.ts'),
  });
  const sources = [];
  let total = 0;
  for (const file of files) {
    const content = await fs.readText(file.relativePath, 256 * 1024);
    total += content.size;
    if (total > 16 * 1024 * 1024) throw new Error('Backend sources exceed the 16 MiB scan limit.');
    sources.push({ path: file.relativePath, source: content.source });
  }
  const result = compileBackend(sources, await readTypeScriptOptions(fs));
  if (!result.model) return { result };
  try {
    const gateways = await readGateways(fs.root, result.model);
    for (const g of gateways.values()) if (g.manifest) await externalDependencies(fs, g.manifest);
    return { result, gateways };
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
