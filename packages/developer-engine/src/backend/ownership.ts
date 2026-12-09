import { posix } from 'node:path';
import { collectImportReferences } from '@srijika/architecture-rules';
import type ts from 'typescript';
import { location } from './declaration.js';
import type { BackendDiagnostic, SourceLocation } from './model.js';

export type SharedDependencies = Map<string, Map<string, SourceLocation>>;

function privateOwner(path: string): string | undefined {
  return path.match(/^(src\/features\/[^/]+(?:\/operations\/[^/]+)?)(?:\/|$)/u)?.[1];
}

function sharedCapability(path: string): string | undefined {
  return path.match(/^src\/shared\/([^/]+)(?:\/|$)/u)?.[1];
}

export function checkBackendImports(
  source: ts.SourceFile,
  diagnostics: BackendDiagnostic[],
  shared: SharedDependencies,
) {
  const fromOwner = privateOwner(source.fileName);
  const fromShared = sharedCapability(source.fileName);
  for (const { node, specifier, typeOnly } of collectImportReferences(source)) {
    if (!specifier.startsWith('.')) continue;
    const target = posix.join(posix.dirname(source.fileName), specifier).replace(/\/$/u, '');
    const toOwner = privateOwner(target);
    if (
      !target.startsWith('src/') ||
      (toOwner &&
        fromOwner !== toOwner &&
        !fromOwner?.startsWith(toOwner + '/') &&
        !toOwner.startsWith((fromOwner ?? '') + '/'))
    ) {
      diagnostics.push({
        ...location(node),
        code: 'backend/import',
        message: 'Import crosses a private owner or source root.',
      });
      continue;
    }
    const toShared = sharedCapability(target);
    if (!toShared || fromShared === toShared) continue;
    const entry = 'src/shared/' + toShared;
    if (
      target !== entry &&
      !['/index', '/index.ts', '/index.js'].includes(target.slice(entry.length))
    ) {
      diagnostics.push({
        ...location(node),
        code: 'backend/import',
        message: 'Import the public entry point of ' + entry + '.',
      });
    } else if (fromShared && !typeOnly) {
      const outgoing = shared.get(fromShared) ?? new Map<string, SourceLocation>();
      outgoing.set(toShared, location(node));
      shared.set(fromShared, outgoing);
    }
  }
}

export function checkSharedCycles(shared: SharedDependencies, diagnostics: BackendDiagnostic[]) {
  const visited = new Set<string>();
  const path = new Set<string>();
  function visit(capability: string) {
    if (visited.has(capability)) return;
    visited.add(capability);
    path.add(capability);
    for (const [dependency, source] of shared.get(capability) ?? []) {
      if (path.has(dependency)) {
        diagnostics.push({
          ...source,
          code: 'backend/shared-cycle',
          message:
            'Runtime dependency from shared/' +
            capability +
            ' to shared/' +
            dependency +
            ' closes a cycle.',
        });
      } else {
        visit(dependency);
      }
    }
    path.delete(capability);
  }
  for (const capability of shared.keys()) visit(capability);
}
