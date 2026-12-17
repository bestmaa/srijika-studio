import {
  BackendImpactIndex,
  architectureImpact,
  loadBackendImpact,
  SrijikaProjectFileSystem,
  type BackendTarget,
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

export async function impactSnapshot(project: ImpactProject, index = new BackendImpactIndex()) {
  const { root, workspaceRoot, target } = project;
  if (target === 'python')
    throw new Error('This extension does not include a Python backend analyzer.');
  const boundary = await SrijikaProjectFileSystem.open(workspaceRoot ?? root);
  boundary.resolve(root);
  const snapshot = project.architectureOnly
    ? await architectureImpact(root, target ?? 'typescript', index)
    : await loadBackendImpact(root, index, target, { standalone: project.standalone ?? false });
  boundary.resolve(snapshot.root);
  return snapshot;
}
