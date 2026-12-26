import { digest } from '../../../impact.js';
import { featureBoundary, type FeatureEdge } from './boundary.js';
import { featureFiles, type FeatureFile } from './files.js';
import { featureScope } from './scope.js';

export interface FeatureSelection {
  feature: string;
  files: FeatureFile[];
  resources: string[];
  operations: string[];
  edges: FeatureEdge[];
  blockers: string[];
  planId?: string;
}

async function inspect(root: string, feature: string) {
  try {
    const scope = await featureScope(root, feature);
    const blockers = new Set<string>();
    const { files, contents } = await featureFiles(scope, feature, blockers);
    const boundary = await featureBoundary(scope, feature, files, contents, blockers);
    const selection: FeatureSelection = {
      feature,
      files,
      ...boundary,
      blockers: [...blockers].sort(),
    };
    if (!blockers.size)
      selection.planId = digest(
        JSON.stringify(['feature-v1', scope.graph.revision, scope.policy.revision, selection]),
      );
    return { selection, contents };
  } catch {
    // Project diagnostics can contain withheld paths, source or absolute filenames.
    throw new Error(
      'Cannot inspect this feature. Check its root, graph, disclosure rules, file sizes and links.',
    );
  }
}

export async function planFeatureExport(root: string, feature: string): Promise<FeatureSelection> {
  return (await inspect(root, feature)).selection;
}

export async function exportFeature(
  root: string,
  feature: string,
  planId: string,
): Promise<{
  selection: FeatureSelection;
  contents: ReadonlyMap<string, Uint8Array>;
}> {
  const snapshot = await inspect(root, feature);
  if (!planId || !snapshot.selection.planId || planId !== snapshot.selection.planId)
    throw new Error('Missing, blocked or stale feature selection. Review a new preview.');
  return snapshot;
}
