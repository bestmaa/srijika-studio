import { resolveContextSelection } from '../workspace-discovery.js';
import { contextBudgetError, ContextRequestError, fits } from './context-budget.js';
import { layerDeep } from './context-layer-deep.js';
import { layerEvidence } from './context-layer-evidence.js';
import { layerRelationship } from './context-layer-relationship.js';
import { visibleContext } from './context-visibility.js';
import { loadProjectImpact, type readContextPath } from './context.js';
import { packFocus } from './focus-pack.js';
import { rankFocus, type FocusCandidate } from './focus-ranking.js';
import { digest, type BackendImpactGraph } from './impact.js';
import { inspectGraph, scopeFailure } from './selection.js';
import type { WorkspaceTarget } from './workspace-choice.js';
import { declaredConnection } from './workspace-impact.js';

export type { FocusRow } from './focus-pack.js';

export interface FocusSearchOptions {
  tokens?: number | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
  layer?: number | undefined;
  expand?: string | undefined;
  revision?: string | undefined;
}

interface ProjectFocusOptions extends FocusSearchOptions {
  app?: string | undefined;
  target?: WorkspaceTarget | undefined;
}

function validated(goal: string, options: FocusSearchOptions) {
  const {
    layer = 1,
    tokens = 1500,
    limit = layer === 4 ? 10 : 40,
    offset = 0,
    expand,
    revision,
  } = options;
  if (
    typeof goal !== 'string' ||
    !goal.trim() ||
    goal.length > 1024 ||
    /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(goal)
  )
    throw new ContextRequestError('Enter a task goal of 1 to 1024 characters.');
  if (!Number.isSafeInteger(tokens) || tokens < 256 || tokens > 16384)
    throw new ContextRequestError('Use 256 to 16384 estimated tokens.');
  if (![1, 2, 3, 4].includes(layer))
    throw new ContextRequestError('Choose a focus layer from 1 to 4.');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > (layer === 4 ? 40 : 100))
    throw new ContextRequestError(
      layer === 4 ? 'Use a limit from 1 to 40.' : 'Use a limit from 1 to 100.',
    );
  if (layer === 1 && (expand !== undefined || revision !== undefined))
    throw new ContextRequestError('Choose layer 2, 3 or 4 to expand a result.');
  if (
    layer !== 1 &&
    (!expand || expand.length > 1024 || !revision || !/^[a-f0-9]{64}$/.test(revision))
  )
    throw new ContextRequestError('Supply a focus item ID and its revision to expand it.');
  if ((layer === 2 || layer === 3) && options.limit !== undefined)
    throw new ContextRequestError('Use a limit on layer 1 or 4.');
  if (!Number.isSafeInteger(offset) || offset < 0 || (layer !== 4 && options.offset !== undefined))
    throw new ContextRequestError('Use a nonnegative offset on layer 4.');
  return { layer, tokens, limit, offset, expand, revision };
}

type ContextPath = Awaited<ReturnType<typeof readContextPath>>;

function contextPath(candidate: FocusCandidate, revision: string): ContextPath {
  const relation = candidate.relation === 'match' ? 'uses' : candidate.relation;
  return {
    version: 1,
    revision,
    origin: candidate.origin,
    target: candidate.node.id,
    relation,
    hops: candidate.path.map(({ id, edge }) => ({
      id,
      relation,
      reason: edge.reason,
      status:
        edge.reason === 'Matches local route'
          ? 'inferred'
          : declaredConnection(edge)
            ? 'declared'
            : 'observed',
      location: edge.location,
    })),
  };
}

async function readFocus(
  root: string,
  raw: BackendImpactGraph,
  goal: string,
  options: FocusSearchOptions,
  prefiltered: boolean,
) {
  const {
    layer,
    tokens,
    limit,
    offset,
    expand,
    revision: requestedRevision,
  } = validated(goal, options);
  const visible = await visibleContext(root, raw);
  const { graph } = visible;
  const withheld =
    (raw.withheld ?? 0) +
    raw.nodes.length -
    graph.nodes.length +
    raw.edges.length -
    graph.edges.length;
  const restricted = prefiltered || visible.restricted || withheld > 0;
  const revision = digest(JSON.stringify([1, graph.revision, goal.trim(), withheld, restricted]));
  if (layer !== 1 && requestedRevision !== revision)
    throw new ContextRequestError(
      'Stale focus revision. Repeat the search and choose a current item.',
    );

  const ranked = rankFocus(graph, goal);
  if (layer === 1) return packFocus(ranked, { revision, tokens, limit, withheld, restricted });

  const candidate = ranked.candidates.find(({ node }) => node.id === expand);
  if (!candidate) throw new ContextRequestError('Choose an accessible item from the focus search.');
  const path = contextPath(candidate, graph.revision);
  const match = candidate.relation === 'match';
  const scope = restricted ? { ...graph, withheld: Math.max(withheld, 1) } : graph;
  const detail =
    layer === 2
      ? match
        ? { ownership: { status: 'inferred' as const, owner: candidate.owner }, hops: [] }
        : await layerRelationship(root, scope, path)
      : layer === 3
        ? match
          ? { evidence: [] }
          : await layerEvidence(root, scope, path)
        : layerDeep(scope, path, { limit, offset });
  const result = {
    version: 1 as const,
    layer,
    revision,
    item: candidate.node.id,
    origin: candidate.origin,
    relation: candidate.relation,
    budget: { tokens, estimatedTokens: 0, bytesPerToken: 3 as const },
    ...detail,
  };
  if (!fits(result, 98304)) {
    if (result.budget.estimatedTokens > 16384)
      throw new ContextRequestError(
        'Focus details exceed 16384 estimated tokens. Choose a smaller layer or limit.',
      );
    throw contextBudgetError(result, 98304);
  }
  return result;
}

export function searchFocusedContext(
  root: string,
  graph: BackendImpactGraph,
  goal: string,
  options: FocusSearchOptions = {},
) {
  return readFocus(root, graph, goal, options, false);
}

export type FocusSearchResult = Awaited<ReturnType<typeof searchFocusedContext>>;

export async function readProjectFocus(
  start: string,
  goal: string,
  options: ProjectFocusOptions = {},
) {
  validated(goal, options);
  const { root, kind } = await resolveContextSelection(start, options.app);
  const backend = kind === 'api' || kind === 'service';
  if (!backend && options.target)
    throw new ContextRequestError('Choose a backend project to use a target.');
  const { graph, filtered } = await (async () => {
    if (!backend)
      return {
        ...(await loadProjectImpact(root, undefined, { sourcePackage: kind === 'package' })),
        filtered: false,
      };
    try {
      return await inspectGraph(root, options.target);
    } catch (error) {
      throw new ContextRequestError(
        scopeFailure(error) ??
          'Cannot inspect this backend. Check the selected root and source files.',
      );
    }
  })();
  return readFocus(root, graph, goal, options, filtered);
}
