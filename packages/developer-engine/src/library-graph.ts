import { isBuiltin } from 'node:module';
import { posix } from 'node:path';
import typescript from 'typescript';
import {
  collectImportReferences,
  collectUnprovenDynamicModuleReferences,
  isSrijikaLibrarySpecifier,
  resolveSrijikaStructureOwner,
} from '@srijika/architecture-rules';
import { sourceKind } from './backend/context-source.js';
import { compareText } from './backend/impact.js';
import { readTypeScriptOptions, typeScriptResolver } from './backend/typescript-resolution.js';
import { disclosurePolicy } from './disclosure.js';
import { libraryBindings, libraryPackage, sourceLocation } from './library-references.js';
import { inspectSrijikaProject } from './project.js';
import {
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  SrijikaProjectFileSystem,
} from './project-filesystem.js';
import { readBatches } from './source-batches.js';

// Quoted export names may contain arbitrary text. Emit identifier-shaped names only.
const identifier = /^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*$/u;
type Location = ReturnType<typeof sourceLocation>;
interface LibraryReference extends Location {
  package: string;
  module: string;
  exportName: string;
  localName: string | null;
  typeOnly: boolean;
  owner: string | null;
}
interface LocalEdge extends Location {
  dependency: string;
  typeOnly: boolean;
}

function ownerLookup(architecture: Parameters<typeof resolveSrijikaStructureOwner>[1]) {
  const cache = new Map<string, string | null>();
  function owner(dir: string): string | null {
    if (dir === '.') return null;
    if (cache.has(dir)) return cache.get(dir)!;
    const match = resolveSrijikaStructureOwner(dir, architecture);
    const value =
      match && match.level !== 'featuresRoot' && match.level !== 'sharedRoot'
        ? match.folder
        : owner(posix.dirname(dir));
    cache.set(dir, value);
    return value;
  }
  return (file: string) => owner(posix.dirname(file));
}

// Reverse local edges once, then visit each consumer at its shortest distance.
// Keep every edge in the graph, including alternate paths and cycles.
function reachable(
  references: LibraryReference[],
  edges: LocalEdge[],
  ownerOf: ReturnType<typeof ownerLookup>,
) {
  const reverse = new Map<string, LocalEdge[]>();
  for (const edge of edges) {
    const list = reverse.get(edge.dependency) ?? [];
    list.push(edge);
    reverse.set(edge.dependency, list);
  }
  const files = [...new Set(references.map((ref) => ref.file))];
  const seen = new Set(files);
  const queue = files.map((file) => ({ file, distance: 0, via: null as string | null }));
  const links: LocalEdge[] = [];
  for (const { file, distance } of queue) {
    for (const edge of reverse.get(file) ?? []) {
      links.push(edge);
      if (seen.has(edge.file)) continue;
      seen.add(edge.file);
      queue.push({ file: edge.file, distance: distance + 1, via: file });
    }
  }
  const consumers = queue.map((item) => ({
    ...item,
    owner: ownerOf(item.file),
    test: sourceKind(item.file) === 'test',
  }));
  return { consumers, edges: links };
}

export async function libraryGraph(directory: string, selector?: string) {
  if (selector !== undefined && (!isSrijikaLibrarySpecifier(selector) || isBuiltin(selector)))
    throw new Error('Choose an exact package name or package subpath.');
  const project = await inspectSrijikaProject(directory);
  const fs = await SrijikaProjectFileSystem.open(project.root);
  const policy = await disclosurePolicy(fs.root);
  if (selector && !policy.allowsText(selector))
    throw new Error('Package selector withheld by disclosure policy.');
  const resolve = typeScriptResolver({
    ...(await readTypeScriptOptions(fs)),
    allowExternalFallback: () => true,
  });
  const ownerOf = ownerLookup(project.architecture);
  const { files, stats } = await fs.walkFilesWithStats([''], {
    maximumFiles: 4096,
    maximumEntries: 32768,
    ignoredDirectoryNames: SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
    allowIgnoredDirectorySymlinks: true,
    stopAtNestedProjectRoots: true,
    acceptFile: (name) => /\.(?:[cm]?[jt]s|[jt]sx)$/iu.test(name) && !/\.d\.[cm]?ts$/iu.test(name),
  });
  const gaps = { withheld: 0, dynamic: 0, unresolved: 0, ambiguous: 0 };
  // Resolve against all paths so that hiding a local baseUrl target never
  // turns a private local import into a visible package binding.
  const paths = new Set(files.map(({ relativePath }) => relativePath));
  const readable = new Set<string>();
  let bytes = 0;
  for (const { relativePath: path, absolutePath } of files) {
    const metadata = stats.get(absolutePath)!;
    if (!policy.allowsPath(path) || metadata.nlink !== 1) {
      gaps.withheld++;
      continue;
    }
    bytes += metadata.size;
    if (metadata.size > 4 * 1024 * 1024 || bytes > 24 * 1024 * 1024)
      throw new Error('Library scan exceeds the 4 MiB per-file or 24 MiB aggregate source limit.');
    readable.add(path);
  }
  const references: LibraryReference[] = [];
  const edges: LocalEdge[] = [];
  const read = async (path: string) => {
    const size = stats.get(fs.resolve(path))!.size;
    return { path, text: (await fs.readText(path, Math.max(1, size))).source };
  };
  let count = 0;
  for await (const { path, text } of readBatches([...readable].sort(compareText), read)) {
    const source = typescript.createSourceFile(path, text, typescript.ScriptTarget.Latest, true);
    gaps.dynamic += collectUnprovenDynamicModuleReferences(source).length;
    for (const ref of collectImportReferences(source)) {
      if (++count > 32768)
        throw new Error('Library scan exceeds the 32768-reference safety limit.');
      const specifier = ref.specifier;
      const target = resolve(path, specifier, paths);
      if (target.kind === 'local') {
        if (!readable.has(target.path)) continue;
        edges.push({
          ...sourceLocation(ref.node),
          dependency: target.path,
          typeOnly: ref.typeOnly,
        });
        continue;
      }
      if (target.kind !== 'external') {
        if (
          !/\.(?:css|scss|sass|less|styl|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|json)$/iu.test(
            specifier,
          )
        )
          gaps[target.kind]++;
        continue;
      }
      if (!isSrijikaLibrarySpecifier(specifier) || isBuiltin(specifier)) continue;
      const name = libraryPackage(specifier);
      if (selector && name !== selector && specifier !== selector) continue;
      if (!policy.allowsText(specifier)) {
        gaps.withheld++;
        continue;
      }
      for (const item of libraryBindings(ref)) {
        if (
          item.exportName.length > 256 ||
          (item.exportName !== '*' &&
            item.exportName !== '<side-effect>' &&
            !identifier.test(item.exportName)) ||
          (item.localName !== null && !identifier.test(item.localName)) ||
          (item.localName?.length ?? 0) > 256 ||
          !policy.allowsText(item.exportName) ||
          !policy.allowsText(item.localName ?? '')
        ) {
          gaps.withheld++;
          continue;
        }
        if (references.length >= 32768)
          throw new Error('Library scan exceeds the 32768-binding safety limit.');
        references.push({ package: name, module: specifier, owner: ownerOf(path), ...item });
      }
    }
  }
  return {
    version: 1 as const,
    selector: selector ?? null,
    references,
    ...reachable(references, edges, ownerOf),
    gaps,
  };
}

export type LibraryGraph = Awaited<ReturnType<typeof libraryGraph>>;

export function libraryImpact(graph: LibraryGraph) {
  const { version, selector, consumers, gaps } = graph;
  if (!selector) throw new Error('Choose a package for an impact report.');
  return {
    version,
    selector,
    assessment: 'potential' as const,
    typeCheck: 'not-run' as const,
    direct: consumers.filter((item) => item.distance === 0).map((item) => item.file),
    downstream: consumers.filter((item) => item.distance > 0),
    owners: [...new Set(consumers.flatMap((item) => (item.owner ? [item.owner] : [])))].sort(
      compareText,
    ),
    tests: consumers.filter((item) => item.test).map((item) => item.file),
    gaps,
  };
}
