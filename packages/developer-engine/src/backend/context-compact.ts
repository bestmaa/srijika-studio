import type { ContextPage } from './context.js';
import type { ContextEvidence } from './context-evidence.js';

type Compact = Extract<ContextPage, { compact: true }>;
type Ref = Compact['target'];
type Item = Compact['items'][number];
type RefRow = [id: string | null, kind: Ref['kind'], file: string, line: number, column: number];
type BaseRow = [...RefRow, relation: Item['relation'], distance: number, inferred: 0 | 1];
type Row = BaseRow | [...BaseRow, ContextEvidence];

function encodeRef({ id, kind, file, line, column }: Ref): RefRow {
  return [id === 'file/' + file ? null : id, kind, file, line, column];
}

function decodeRef([id, kind, file, line, column]: RefRow): Ref {
  return { id: id ?? 'file/' + file, kind, file, line, column };
}

export function encodeCompactContext(page: Compact) {
  return {
    ...page,
    version: 2 as const,
    target: encodeRef(page.target),
    items: page.items.map((item): Row => {
      const row: BaseRow = [
        ...encodeRef(item),
        item.relation,
        item.distance,
        item.inferred ? 1 : 0,
      ];
      return item.evidence ? [...row, item.evidence] : row;
    }),
  };
}

export function decodeCompactContext(page: ReturnType<typeof encodeCompactContext>): Compact {
  return {
    ...page,
    version: 1,
    target: decodeRef(page.target),
    items: page.items.map(
      ([id, kind, file, line, column, relation, distance, inferred, evidence]) => ({
        ...decodeRef([id, kind, file, line, column]),
        relation,
        distance,
        ...(inferred && { inferred: true as const }),
        ...(evidence && { evidence }),
      }),
    ),
  };
}
