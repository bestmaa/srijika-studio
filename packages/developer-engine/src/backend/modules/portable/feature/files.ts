import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { SRIJIKA_IGNORED_PROJECT_DIRECTORIES } from '../../../../project-filesystem.js';
import { workspaceMarkers } from '../../../../workspace-markers.js';
import { compareText } from '../../../impact.js';
import { resourceSuffixes } from '../../../declaration-readers.js';
import type { FeatureScope } from './scope.js';

export function fileKind(path: string) {
  if (/\.md$/i.test(path)) return 'documentation';
  if (!/\.(?:[cm]?[jt]sx?|go|rs|py|css)$/i.test(path)) return;
  if (resourceSuffixes.some((suffix) => path.endsWith(suffix))) return 'schema';
  if (/(?:^|\/)(?:tests?|__tests__|e2e)\/|\.(?:test|spec)\.|_test\.|\/test_[^/]+\.py$/i.test(path))
    return 'test';
  if (/\.(?:[jt]sx|css)$/i.test(path)) return 'ui';
  if (/\/operations\/|\.action\./.test(path)) return 'operation';
  return 'source';
}

export interface FeatureFile {
  path: string;
  kind: NonNullable<ReturnType<typeof fileKind>>;
  sha256: string;
}

export async function featureFiles(scope: FeatureScope, feature: string, blockers: Set<string>) {
  const { fs, policy, allowsPath } = scope;
  const contents = new Map<string, Uint8Array>();
  const files: FeatureFile[] = [];
  const candidates = await fs.walkFiles([feature], {
    maximumFiles: 1024,
    maximumEntries: 8192,
    ignoredDirectoryNames: SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  });
  const indexed = new Set(scope.graph.nodes.map((node) => node.location.file));
  let remaining = 16 * 1024 * 1024;
  for (const { relativePath: path } of candidates.sort((a, b) =>
    compareText(a.relativePath, b.relativePath),
  )) {
    const name = posix.basename(path);
    if (
      workspaceMarkers.some(([, marker]) => name === marker) ||
      ['package.json', 'Cargo.toml', 'go.mod', 'pyproject.toml'].includes(name) ||
      name === 'srijika.disclosure.json'
    )
      throw new Error('Nested project.');
    const kind = fileKind(path);
    if (!kind || !allowsPath(path)) continue;
    if ((await fs.inspectRegularFile(path)).nlink !== 1) throw new Error('Hard link.');
    const { data } = await fs.readBytes(path, 1024 * 1024);
    remaining -= data.length;
    if (remaining < 0 || files.length >= 512) throw new Error('Feature too large.');
    const source = new TextDecoder('utf-8', { fatal: true }).decode(data);
    if (
      /(?:access[_-]?key(?:[_-]?id)?|database[_-]?url|client[_-]?secret|credentials)\s*["']?\s*[:=]/iu.test(
        source,
      ) ||
      !policy.allowsText(source.replace(/[\r\n\t]/g, ' '))
    ) {
      blockers.add('Review withheld content in the feature.');
      continue;
    }
    if (!indexed.has(path) && kind !== 'documentation' && !path.endsWith('.css'))
      blockers.add('Check source files missing from the ownership graph.');
    contents.set(path, data);
    files.push({ path, kind, sha256: createHash('sha256').update(data).digest('hex') });
  }
  if (!files.some((f) => indexed.has(f.path)))
    blockers.add('Choose a feature with indexed source.');
  return { files, contents };
}
