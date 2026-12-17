import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import {
  BackendImpactIndex,
  inspectBackendArchitecture,
  loadBackendImpact,
  nativeImpact,
  SrijikaProjectFileSystem,
  type BackendTarget,
  type ImpactPart,
} from '@srijika/developer-engine';

export interface ImpactProject {
  root: string;
  workspaceRoot?: string;
  target?: BackendTarget;
  architectureOnly?: boolean;
  standalone?: boolean;
  isCurrent?: () => boolean;
  refresh?: () => boolean;
}

async function typescriptImpact(fs: SrijikaProjectFileSystem, part: ImpactPart, hashes: string[]) {
  const { files, dependencies } = await inspectBackendArchitecture(fs.root, 'typescript');
  const active = new Set(files.map((f) => f.path));
  for (const { path, owner } of files) {
    const test = /(?:^|\/)(?:tests?|__tests__|e2e)\/|\.(?:test|spec)\./u.test(path);
    const { source } = await fs.readText(path, 256 * 1024);
    hashes.push(path + ':' + createHash('sha256').update(source).digest('hex'));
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

export async function impactSnapshot(project: ImpactProject, index = new BackendImpactIndex()) {
  const { root, workspaceRoot, target } = project;
  if (target === 'python')
    throw new Error('This extension does not include a Python backend analyzer.');
  const boundary = await SrijikaProjectFileSystem.open(workspaceRoot ?? root);
  boundary.resolve(root);
  if (!project.architectureOnly) {
    const snapshot = await loadBackendImpact(root, index, target, {
      standalone: project.standalone ?? false,
    });
    boundary.resolve(snapshot.root);
    return snapshot;
  }
  const api = await SrijikaProjectFileSystem.open(root);
  const part: ImpactPart = { nodes: [], edges: [] };
  const hashes: string[] = [];
  if (target === 'go' || target === 'rust') await nativeImpact(api, '', target, part, hashes);
  else await typescriptImpact(api, part, hashes);
  const revision = createHash('sha256').update(hashes.sort().join('\n')).digest('hex');
  const graph = index.update(
    { version: 1, resources: [], locations: {}, dependencies: [] },
    '',
    part,
    revision,
  );
  return { root: api.root, graph };
}
