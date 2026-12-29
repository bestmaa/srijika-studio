import { posix } from 'node:path';
import ts from 'typescript';
import {
  collectImportReferences,
  collectUnprovenDynamicModuleReferences,
} from '@srijika/architecture-rules';
import type { BrowserEdge, Issue } from '../browser/graph.js';
import { jsonSpans } from '../backend/impact-locations.js';
import { readGameManifest } from './manifest.js';

function slot(file: string) {
  return /^public\/src\/features\/[^/]+\/slots\/([^/]+)\//u.exec(file)?.[1];
}

function privateImports(files: Map<string, string>, ids: Set<string>, issues: Issue[]) {
  for (const [file, source] of files) {
    if (!/\.m?js$/u.test(file)) continue;
    const id = slot(file) ?? /^tests\/([^/]+)\.test\.m?js$/u.exec(file)?.[1];
    if (!id || !ids.has(id)) continue;
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const issue = (node: ts.Node, message: string) => {
      const line = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
      issues.push({ file, line, message });
    };
    for (const node of collectUnprovenDynamicModuleReferences(tree))
      issue(node, 'Use a literal module import inside a level.');
    for (const { node, specifier } of collectImportReferences(tree)) {
      let local: string;
      try {
        local = decodeURIComponent(specifier.split(/[?#]/u)[0]!).replaceAll('\\', '/');
      } catch {
        issue(node, 'Invalid level module reference.');
        continue;
      }
      if (!local.startsWith('.') && !local.startsWith('/')) continue;
      const to = posix.join(local.startsWith('/') ? 'public' : posix.dirname(file), local);
      const other = slot(to);
      if (other && other !== id)
        issue(
          node,
          'Private cross-level import from ' +
            id +
            ' to ' +
            other +
            '. Move reusable logic to shared code.',
        );
    }
  }
}

export function gameLevelEdges(
  source: string,
  manifest: string,
  files: Map<string, string>,
  edges: BrowserEdge[],
  issues: Issue[],
) {
  if (source.trimStart().startsWith('['))
    throw new Error('Use a version 2 object for grid-v2 levels.');
  const { levels } = readGameManifest(source);
  const position = jsonSpans(manifest, source);
  const rows = new Map<string, number>();
  const raw = JSON.parse(source) as { levels: { id: string }[] };
  raw.levels.forEach(({ id }, index) => rows.set(id, position(['levels', index, 'id'])?.line ?? 1));
  for (const level of levels) {
    const from = 'level:' + level.id;
    const line = rows.get(level.id)!;
    edges.push({ from: manifest, to: from, kind: 'level', line });
    if (level.next) edges.push({ from, to: 'level:' + level.next, kind: 'next', line });
    for (const dependency of level.requires ?? [])
      edges.push({ from, to: 'level:' + dependency, kind: 'requires', line });
    for (const path of [...(level.assets ?? []), ...(level.behavior ? [level.behavior] : [])]) {
      const to = 'public/' + path;
      edges.push({ from, to, kind: path === level.behavior ? 'behavior' : 'asset', line });
      const content = files.get(to);
      if (content === undefined)
        issues.push({
          file: manifest,
          line,
          message: 'Missing dependency for ' + level.id + ': ' + to,
        });
      else if (path.endsWith('.json')) {
        try {
          JSON.parse(content);
        } catch {
          issues.push({ file: to, line: 1, message: 'Invalid JSON asset for ' + level.id + '.' });
        }
      }
    }
    for (const suffix of ['.test.js', '.test.mjs']) {
      const test = 'tests/' + level.id + suffix;
      if (files.has(test)) edges.push({ from: test, to: from, kind: 'test', line: 1 });
    }
  }
  privateImports(files, new Set(rows.keys()), issues);
}
