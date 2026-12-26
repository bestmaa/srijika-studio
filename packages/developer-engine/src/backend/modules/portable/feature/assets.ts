import { posix } from 'node:path';
import ts from 'typescript';
import { collectImportReferences } from '@srijika/architecture-rules';
import { projectImportResolver } from '../../../context-source.js';
import type { FeatureEdge } from './boundary.js';
import type { FeatureScope } from './scope.js';

// The script graph deliberately omits styles and non-script assets.
export async function assetEdges(
  scope: FeatureScope,
  feature: string,
  contents: ReadonlyMap<string, Uint8Array>,
) {
  const { fs, prefix, graph, allowsPath } = scope;
  const resolve = await projectImportResolver(fs, prefix);
  const indexed = new Set([...graph.nodes.map((n) => n.location.file), ...contents.keys()]);
  const edges: FeatureEdge[] = [];
  for (const [path, bytes] of contents) {
    if (!/\.[cm]?[jt]sx?$/i.test(path)) continue;
    const source = ts.createSourceFile(
      path,
      new TextDecoder().decode(bytes),
      ts.ScriptTarget.Latest,
      true,
    );
    for (const { specifier, node } of collectImportReferences(source)) {
      const target = resolve(path, specifier, indexed);
      if (target.kind === 'external') continue;
      const ext = posix.extname(specifier.split(/[?#]/)[0]!);
      if ((!ext || /^\.[cm]?[jt]sx?$/i.test(ext)) && !specifier.includes('?')) continue;
      if (
        target.kind === 'local' &&
        indexed.has(target.path) &&
        /\.[cm]?[jt]sx?$/i.test(target.path)
      )
        continue;
      const file =
        target.kind === 'local'
          ? target.path
          : target.candidates.length === 1
            ? target.candidates[0]
            : undefined;
      if (file && contents.has(file)) continue;
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      const shared =
        file &&
        !file.startsWith(feature + '/') &&
        /\.css$/i.test(file) &&
        allowsPath(file) &&
        (await fs.isRegularFile(file));
      edges.push(
        shared ? { kind: 'shared', path, line, related: file } : { kind: 'unresolved', path, line },
      );
      if (edges.length > 1024) throw new Error('Too many asset dependencies.');
    }
  }
  return edges;
}
