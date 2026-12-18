import { posix } from 'node:path';
import { SrijikaProjectFileSystem } from '../project-filesystem.js';
import { inspectTypeScriptArchitecture } from './architecture-only.js';
import { BackendImpactIndex, digest, type BackendImpactGraph, type ImpactPart } from './impact.js';
import { pythonImpact } from './impact-python.js';
import { nativeImpact } from './impact-native.js';
import type { WorkspaceTarget } from './workspace-choice.js';

async function typescriptImpact(fs: SrijikaProjectFileSystem, part: ImpactPart, hashes: string[]) {
  const { files, dependencies } = await inspectTypeScriptArchitecture(fs, (path, source) => {
    hashes.push(path + ':' + digest(source));
  });
  const active = new Set(files.map((f) => f.path));
  for (const { path, owner } of files) {
    const test = /(?:^|\/)(?:tests?|__tests__|e2e)\/|\.(?:test|spec)\./u.test(path);
    part.nodes.push({
      id: 'file/' + path,
      kind: test ? 'test' : owner.kind === 'shared' ? 'shared' : 'logic',
      label: posix.basename(path),
      location: { file: path, line: 1, column: 1 },
    });
  }
  for (const { target, location, typeOnly } of dependencies) {
    if (target.kind === 'external') continue;
    const from = 'file/' + location.file;
    if (target.kind === 'local' && active.has(target.path)) {
      part.edges.push({
        from,
        to: 'file/' + target.path,
        location,
        reason: typeOnly ? 'Imports type' : 'Imports module',
      });
    } else {
      const to = 'uncertain/' + from + '/' + location.start;
      part.nodes.push({ id: to, kind: 'uncertain', label: 'Unresolved import', location });
      part.edges.push({ from, to, location, reason: 'Check import target' });
    }
  }
}

// All graph paths are relative to this package, including in a multi-app workspace.
export async function architectureImpact(
  root: string,
  target: WorkspaceTarget,
  index = new BackendImpactIndex(),
): Promise<{ root: string; graph: BackendImpactGraph }> {
  if (target !== 'go' && target !== 'rust' && target !== 'typescript' && target !== 'python')
    throw new Error('Choose a TypeScript, Go, Rust or Python architecture target.');
  const api = await SrijikaProjectFileSystem.open(root);
  const part: ImpactPart = { nodes: [], edges: [] };
  const hashes = ['target:' + target];
  if (target === 'go' || target === 'rust') await nativeImpact(api, '', target, part, hashes);
  else if (target === 'python') await pythonImpact(api, '', part, hashes);
  else await typescriptImpact(api, part, hashes);
  const revision = digest(hashes.sort().join('\n'));
  const graph = index.update(
    { version: 1, resources: [], locations: {}, dependencies: [] },
    '',
    part,
    revision,
  );
  return { root: api.root, graph };
}
