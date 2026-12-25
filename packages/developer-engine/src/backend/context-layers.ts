import {
  ContextRequestError,
  readContextPage,
  resolveContextPath,
  type ContextRequest,
} from './context.js';
import { layerDeep } from './context-layer-deep.js';
import { layerEvidence } from './context-layer-evidence.js';
import { layerRelationship } from './context-layer-relationship.js';
import type { BackendImpactGraph } from './impact.js';

export interface LayerOptions extends ContextRequest {
  layer: number;
  expand?: string;
  estimate?: boolean;
  deepDepth?: number;
}

function measure(layer: number, result: object) {
  const bytes = Buffer.byteLength(JSON.stringify(result));
  return { layer, bytes, estimatedTokens: Math.ceil(bytes / 3), bytesPerToken: 3 as const };
}

function bounded<T extends object>(result: T, options: LayerOptions) {
  const { layer, tokens, bytes = 16384, estimate } = options;
  const cost = measure(layer, result);
  const bySize = cost.bytes > bytes;
  const byTokens = tokens !== undefined && cost.estimatedTokens > tokens;
  if (estimate) {
    const preview = { ...cost, fits: !bySize && !byTokens };
    const size = measure(layer, preview);
    if (tokens !== undefined && size.estimatedTokens > tokens)
      throw new ContextRequestError(
        'Increase --tokens to fit the cost preview. Minimum ' +
          size.estimatedTokens +
          ' estimated tokens, ' +
          size.bytes +
          ' UTF-8 bytes.',
      );
    return preview;
  }
  if (!bySize && !byTokens) return result;
  const limits = [byTokens && '--tokens', bySize && '--bytes'].filter(Boolean).join(' and ');
  const advice =
    cost.bytes > 98304
      ? 'No supported page fits. Reduce depth or limit.'
      : 'Recommended ' +
        [
          byTokens && '--tokens ' + Math.ceil(cost.estimatedTokens / 100) * 100,
          bySize && '--bytes ' + Math.ceil(cost.bytes / 1024) * 1024,
        ]
          .filter(Boolean)
          .join(' ') +
        '.';
  throw new ContextRequestError(
    'Increase ' +
      limits +
      ' for this layer. Minimum ' +
      cost.estimatedTokens +
      ' estimated tokens, ' +
      cost.bytes +
      ' UTF-8 bytes. ' +
      advice,
  );
}

export async function readContextLayer(
  root: string,
  graph: BackendImpactGraph,
  selector: string,
  options: LayerOptions,
) {
  const { layer, expand, deepDepth, bytes = 16384, tokens, offset = 0, limit, revision } = options;
  if (
    ![1, 2, 3, 4].includes(layer) ||
    options.evidence ||
    options.delta !== undefined ||
    options.compact ||
    options.budget !== undefined ||
    (layer !== 1 && (options.quality || options.compactV2)) ||
    (layer !== 4 && deepDepth !== undefined)
  )
    throw new ContextRequestError(
      'Use layer 1 for Compact V2 or layers 2–4 with one item. Use numeric budgets and request each layer separately.',
    );
  if (layer === 1) {
    if (expand !== undefined) throw new ContextRequestError('Select a context origin for layer 1.');
    const page = await readContextPage(root, graph, selector, { ...options, compactV2: true });
    return bounded(page, options);
  }
  if (!expand || !revision)
    throw new ContextRequestError('Supply an item ID and the original revision for expansion.');
  if (
    !Number.isSafeInteger(bytes) ||
    bytes < 1024 ||
    bytes > 98304 ||
    (tokens !== undefined && (!Number.isSafeInteger(tokens) || tokens < 1 || tokens > 98304))
  )
    throw new ContextRequestError('Use --tokens 1–98304 and --bytes 1024–98304.');
  if (layer !== 4 && (offset !== 0 || limit !== undefined))
    throw new ContextRequestError('Only layer 4 supports paging an expansion.');
  const {
    path,
    graph: scope,
    restricted,
  } = await resolveContextPath(root, graph, selector, expand, {
    revision,
    bytes: 98304,
    ...(options.rank && { rank: options.rank }),
    ...(options.depth !== undefined && { depth: options.depth }),
  });
  const detail =
    layer === 2
      ? await layerRelationship(root, scope, path)
      : layer === 3
        ? await layerEvidence(root, scope, path)
        : layerDeep(options.restricted || restricted ? { ...scope, withheld: 1 } : scope, path, {
            offset,
            ...(limit !== undefined && { limit }),
            ...(deepDepth !== undefined && { depth: deepDepth }),
          });
  return bounded({ version: 1 as const, layer, revision, item: expand, ...detail }, options);
}
