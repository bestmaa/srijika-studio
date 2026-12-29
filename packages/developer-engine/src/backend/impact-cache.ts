import { join } from 'node:path';
import { disclosurePolicy } from '../disclosure.js';
import {
  incrementalGraph,
  type GraphSnapshot,
  type IncrementalGraphStats,
} from './incremental-graph.js';
import { reserveSummaries } from './impact-lease.js';
import { clearSessions } from './session-storage.js';
import type { RequestVariant } from './context-requests.js';
import type { BackendAnalysisStats } from './analysis-index.js';
import {
  cacheFile,
  privateCacheFile,
  type CacheRecords,
  type PropertySpan,
  type PackedSummary,
} from './impact-cache-storage.js';
import { digest, type ImpactLocation } from './impact.js';

export interface ImpactCacheOptions {
  cache?: 'memory' | 'disk' | 'off' | 'clear';
  onStats?: (stats: ImpactCacheStats) => void;
  onSource?: (file: string, text: string, links: readonly SourceLink[]) => void;
}

export interface ImpactCacheStats {
  mode: NonNullable<ImpactCacheOptions['cache']>;
  parsed: number;
  reused: number;
  persistence: 'disabled' | 'saved' | 'unchanged' | 'unavailable' | 'cleared';
  elapsedMs: number;
  sharing?: {
    state: 'acquired' | 'waited' | 'recovered' | 'busy' | 'unavailable';
    waitMs: number;
    bytes: number;
  };
  analysis?: BackendAnalysisStats;
  incremental?: IncrementalGraphStats;
}

export interface SourceLink {
  kind: 'import' | 'route' | 'request' | 'operation';
  target?: string;
  method?: string;
  variants?: RequestVariant[];
  at: ImpactLocation;
}
export interface SourceSummary {
  links: SourceLink[];
  properties?: PropertySpan[];
}

// Reconstruct module specifiers from the current, hash-checked source. Escapes,
// request metadata and call expressions require a fresh parse.
function pack(summary: SourceSummary, text: string): PackedSummary | undefined {
  const spans = [];
  for (const { kind, target, at } of summary.links) {
    const { start, end, line, column } = at;
    if (
      kind !== 'import' ||
      start === undefined ||
      end === undefined ||
      text.slice(start + 1, end - 1) !== target
    )
      return;
    spans.push([start, end, line, column]);
  }
  return [spans, summary.properties ?? []];
}

function unpack(
  [spans, properties]: PackedSummary,
  file: string,
  text: string,
): SourceSummary | undefined {
  const links: SourceLink[] = [];
  let previousEnd = 0;
  for (const [start, end, line, column] of spans) {
    if (
      start === undefined ||
      start < previousEnd ||
      !end ||
      !line ||
      !column ||
      end > text.length ||
      end <= start + 1 ||
      !/['"`]/.test(text[start]!) ||
      text[start] !== text[end - 1]
    )
      return;
    previousEnd = end;
    links.push({
      kind: 'import',
      target: text.slice(start + 1, end - 1),
      at: { file, start, end, line, column },
    });
  }
  let remaining = text.length;
  for (const [hash, start, end, line, column] of properties) {
    remaining -= end - start;
    if (
      remaining < 0 ||
      !line ||
      !column ||
      end <= start ||
      end > text.length ||
      digest(text.slice(start, end)) !== hash
    )
      return;
  }
  return { links, properties };
}

interface MemoryEntry {
  records?: CacheRecords;
  graph?: GraphSnapshot | undefined;
}
const memory = new Map<string, MemoryEntry>();

function reserveEntry(project: string) {
  const entry = { ...memory.get(project) };
  memory.delete(project);
  memory.set(project, entry);
  if (memory.size > 4) memory.delete(memory.keys().next().value!);
  return entry;
}

async function policyScope(root: string, roots: string[]) {
  const revisions = [];
  for (const app of ['', ...roots])
    revisions.push((await disclosurePolicy(join(root, app))).revision);
  return digest(JSON.stringify(revisions));
}

const maxUnits = 90000;
type Disk = Awaited<ReturnType<typeof cacheFile>>;

export async function openImpactCache(root: string, options: ImpactCacheOptions, start: number) {
  const project = digest(root);
  const mode = options.cache ?? 'memory';
  if (!['memory', 'disk', 'off', 'clear'].includes(mode))
    throw new Error('Invalid graph cache mode.');
  let disk: Disk;
  let persistence: ImpactCacheStats['persistence'] = 'disabled';
  if (mode === 'clear') {
    memory.delete(project);
    await clearSessions(project);
    try {
      const lock = await reserveSummaries(project);
      if (!lock) throw new Error('Project cache is in use.');
      try {
        await cacheFile(project, true);
        await privateCacheFile('delta-' + project, true);
        persistence = 'cleared';
      } finally {
        await lock.release();
      }
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
        throw new Error('Could not safely clear the graph cache.', { cause: error });
      }
      persistence = 'cleared';
    }
  }
  let sharing: ImpactCacheStats['sharing'];
  let scope = '';
  const entry = mode === 'memory' ? reserveEntry(project) : undefined;
  let previous = entry?.records;
  let graph: ReturnType<typeof incrementalGraph> | undefined;
  const next: CacheRecords = new Map();
  let parsed = 0,
    reused = 0,
    units = 0;
  return {
    async analyze(roots: string[], run: () => Promise<void>) {
      if (entry) scope = await policyScope(root, roots);
      if (mode !== 'disk') return run();
      const begin = performance.now();
      let unavailable = false;
      const lock = await reserveSummaries(project).catch(() => {
        unavailable = true;
        return undefined;
      });
      sharing = {
        state: lock?.state ?? (unavailable ? 'unavailable' : 'busy'),
        waitMs: Math.round(performance.now() - begin),
        bytes: 0,
      };
      persistence = 'unavailable';
      if (!lock) return run();
      try {
        scope = await policyScope(root, roots);
        disk = await cacheFile(project, false).catch(() => undefined);
        if (!disk) sharing.state = 'unavailable';
        previous = disk?.records;
        await run();
        if (disk && (await lock.held())) {
          persistence = await disk.save(next).catch(() => 'unavailable' as const);
          sharing.bytes = Buffer.byteLength(JSON.stringify([...next]));
        }
        if (persistence === 'unavailable') sharing.state = 'unavailable';
      } finally {
        await lock.release();
      }
    },
    read(file: string, fingerprint: string, text: string, parse: () => SourceSummary) {
      const key = digest(JSON.stringify([2, project, scope, file, fingerprint]));
      const packed = previous?.get(key);
      let summary = packed && unpack(packed, file, text);
      if (summary) reused++;
      else {
        parsed++;
        summary = parse();
      }
      if (mode === 'memory' || disk) {
        const record = pack(summary, text);
        if (record) {
          units += 1 + record[0].length + record[1].length;
          if (units <= maxUnits) next.set(key, record);
        }
      }
      options.onSource?.(file, text, structuredClone(summary.links));
      return summary;
    },
    graph(configuration: string, hashes: Map<string, string>, references: number) {
      if (!entry) return;
      graph = incrementalGraph(entry.graph, configuration, scope, hashes, references);
      return graph;
    },
    finish(analysis?: BackendAnalysisStats) {
      // A newer scan or a clear may have replaced the entry while we were reading.
      if (entry && memory.get(project) === entry) {
        entry.records = next;
        entry.graph = graph?.snapshot();
      }

      options.onStats?.({
        mode,
        parsed,
        reused,
        persistence,
        elapsedMs: performance.now() - start,
        ...(analysis && { analysis }),
        ...(graph && { incremental: graph.stats }),
        ...(sharing && { sharing }),
      });
    },
  };
}

export type ImpactCache = Awaited<ReturnType<typeof openImpactCache>>;
