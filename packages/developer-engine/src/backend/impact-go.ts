import { createHash } from 'node:crypto';
import type { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { analyzeGoProject } from './go-analyzer.js';
import { directory } from './go-packages.js';
import type { GoSyntax } from './go-syntax.js';
import type { SourceScan } from './impact-source.js';

type Source = SourceScan['files'][number];
type Package = { production: Source[]; tests: Source[] };

export async function goImpact(fs: SrijikaProjectFileSystem): Promise<SourceScan> {
  const inputs: string[] = [];
  // Digest precisely the inputs used to select active sources and resolve imports.
  const { workspace, syntax, report } = await analyzeGoProject(fs, (path, source) => {
    inputs.push(path + ':' + createHash('sha256').update(source).digest('hex'));
  });
  const files = new Map<string, Source>();
  const packages = new Map<string, Package>();
  for (const source of workspace.sources) {
    const tree = syntax.get(source.path);
    if (!tree) continue;
    const file: Source = { ...source, imports: [] };
    if (tree.tests.length) file.tests = tree.tests;
    files.set(file.path, file);
    const key = directory(file.path) + '/' + tree.name;
    const group: Package = packages.get(key) ?? { production: [], tests: [] };
    (file.path.endsWith('_test.go') ? group.tests : group.production).push(file);
    packages.set(key, group);
    const partial = tree.diagnostics.find(({ code }) => code === 'backend/syntax');
    if (partial)
      file.imports.push({
        line: partial.line,
        column: partial.column,
        reason: 'Go syntax limits dependency analysis',
      });
  }
  for (const { location, target } of report.dependencies) {
    if (target.kind === 'external') continue;
    const { file, line, column } = location;
    files.get(file)!.imports.push(
      target.kind === 'local'
        ? { path: target.path, line, column, reason: 'Go package import' }
        : {
            line,
            column,
            reason:
              target.kind === 'ambiguous'
                ? 'Ambiguous Go package import'
                : 'Unresolved Go package import',
          },
    );
  }
  for (const group of packages.values()) linkPackage(group, syntax);
  return { files: [...files.values()], inputs: inputs.sort() };
}

// Sibling files can use each other's declarations without an explicit import.
// A star retains reachability without building a quadratic package graph.
function linkPackage({ production, tests }: Package, syntax: Map<string, GoSyntax>) {
  function link(from: Source, to: Source, reason: string) {
    const { line, column } = syntax.get(from.path)!.location;
    from.imports.push({ path: to.path, line, column, reason });
  }
  function siblings(files: Source[], reason: string) {
    const [first, ...others] = files;
    if (!first) return;
    for (const member of others) {
      link(member, first, reason);
      link(first, member, reason);
    }
  }
  siblings(production, 'Compiled in the same package');
  siblings(tests, 'Compiled in the same test package');
  const anchor = production[0];
  if (!anchor) return;
  const targets = production.length <= 16 ? production : [anchor];
  for (const test of tests) {
    for (const target of targets) link(test, target, 'Go package test');
  }
}
