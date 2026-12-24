import { loadWorkspaceGraph } from './workspace-graph.js';
import { SrijikaProjectFileSystem } from './project-filesystem.js';
import {
  selectInspection,
  type InspectionGraph,
  type InspectionLocation,
  type InspectionNode,
} from './extension-view.js';

export interface InspectionOptions {
  cache?: 'off' | 'memory';
}
export interface InspectionOpenRequest {
  id: string;
  revision: string;
}
export interface InspectionHost {
  approve: (node: Readonly<InspectionNode>) => boolean | Promise<boolean>;
  open: (location: Readonly<InspectionLocation>) => void | Promise<void>;
}
export type InspectionOpenStatus = 'opened' | 'denied' | 'stale' | 'unavailable';

export async function loadInspectionGraph(
  root: string,
  options: InspectionOptions = {},
): Promise<InspectionGraph> {
  return loadWorkspaceGraph(root, { cache: options.cache === 'memory' ? 'memory' : 'off' });
}

/** Resolve the graph ID again after review. The caller never supplies a source path. */
export async function openInspectionSource(
  root: string,
  request: InspectionOpenRequest,
  host?: InspectionHost,
  options: InspectionOptions = {},
): Promise<InspectionOpenStatus> {
  if (!host || typeof host.approve !== 'function' || typeof host.open !== 'function')
    return 'unavailable';
  if (
    !request ||
    typeof request !== 'object' ||
    Object.keys(request).some((key) => key !== 'id' && key !== 'revision')
  )
    return 'denied';
  const { id, revision } = request;
  if (
    typeof id !== 'string' ||
    !id ||
    id.length > 2048 ||
    typeof revision !== 'string' ||
    !/^[a-f0-9]{64}$/.test(revision)
  )
    return 'denied';
  try {
    const fs = await SrijikaProjectFileSystem.open(root);
    const select = async () =>
      selectInspection(await loadInspectionGraph(fs.root, options), { id, revision, limit: 1 });
    const initial = await select();
    if (initial.status === 'stale') return 'stale';
    if (!initial.selected || initial.selected.kind === 'uncertain') return 'denied';
    if ((await host.approve(initial.selected)) !== true) return 'denied';
    const current = await select();
    if (
      !current.selected ||
      current.status !== 'ready' ||
      JSON.stringify(current.selected) !== JSON.stringify(initial.selected)
    )
      return 'stale';
    const { location } = current.selected;
    const { file, line, column, end } = location;
    if ((await fs.inspectRegularFile(file)).nlink !== 1) return 'denied';
    const { source } = await fs.readText(file, 2 * 1024 * 1024);
    const row = source.split(/\r?\n/)[line - 1];
    if (row === undefined || column > row.length + 1 || (end !== undefined && end > source.length))
      return 'stale';
    await host.open(location);
    return 'opened';
  } catch {
    return 'unavailable';
  }
}
