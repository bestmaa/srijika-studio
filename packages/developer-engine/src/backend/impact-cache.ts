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
  analysis?: BackendAnalysisStats;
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

const memory = new Map<string, CacheRecords>();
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
  }
  if (mode === 'disk' || mode === 'clear') {
    try {
      disk = await cacheFile(project, mode === 'clear');
      if (mode === 'clear') {
        await privateCacheFile('delta-' + project, true);
        persistence = 'cleared';
      }
    } catch (error) {
      if (mode === 'clear') {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
          throw new Error('Could not safely clear the graph cache.', { cause: error });
        }
        persistence = 'cleared';
      } else persistence = 'unavailable';
    }
  }
  const previous = mode === 'memory' ? memory.get(project) : disk?.records;
  const next: CacheRecords = new Map();
  let parsed = 0,
    reused = 0,
    units = 0;
  return {
    read(file: string, fingerprint: string, text: string, parse: () => SourceSummary) {
      const key = digest(JSON.stringify([1, project, file, fingerprint]));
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
      options.onSource?.(file, text, summary.links);
      return summary;
    },
    async finish(analysis?: BackendAnalysisStats) {
      if (mode === 'memory') {
        memory.delete(project);
        memory.set(project, next);
        if (memory.size > 4) memory.delete(memory.keys().next().value!);
      }
      if (disk) persistence = await disk.save(next).catch(() => 'unavailable' as const);
      options.onStats?.({
        mode,
        parsed,
        reused,
        persistence,
        elapsedMs: performance.now() - start,
        ...(analysis && { analysis }),
      });
    },
  };
}

export type ImpactCache = Awaited<ReturnType<typeof openImpactCache>>;
