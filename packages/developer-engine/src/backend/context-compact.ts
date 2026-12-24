import type { ContextPage } from './context.js';
import type { ContextEvidence } from './context-evidence.js';

type Compact = Extract<ContextPage, { compact: true }>;
type Ref = Compact['target'];
type Item = Compact['items'][number];
export type CompactContextRef = [
  id: string | null,
  kind: Ref['kind'],
  file: string,
  line: number,
  column: number,
];
export type CompactContextFact = [
  ...CompactContextRef,
  relation: Item['relation'],
  distance: number,
  inferred: 0 | 1,
];
type Row = CompactContextFact | [...CompactContextFact, ContextEvidence];

export function encodeCompactRef({ id, kind, file, line, column }: Ref): CompactContextRef {
  return [id === 'file/' + file ? null : id, kind, file, line, column];
}

export function decodeCompactRef([id, kind, file, line, column]: CompactContextRef): Ref {
  return { id: id ?? 'file/' + file, kind, file, line, column };
}

export function encodeCompactFact(item: Item): CompactContextFact {
  return [...encodeCompactRef(item), item.relation, item.distance, item.inferred ? 1 : 0];
}

export function decodeCompactFact([
  id,
  kind,
  file,
  line,
  column,
  relation,
  distance,
  inferred,
]: CompactContextFact): Item {
  return {
    ...decodeCompactRef([id, kind, file, line, column]),
    relation,
    distance,
    ...(inferred && { inferred: true as const }),
  };
}

export function encodeCompactContext(page: Compact) {
  return {
    ...page,
    version: 2 as const,
    target: encodeCompactRef(page.target),
    items: page.items.map((item): Row => {
      const row = encodeCompactFact(item);
      return item.evidence ? [...row, item.evidence] : row;
    }),
  };
}

export function decodeCompactContext(page: ReturnType<typeof encodeCompactContext>): Compact {
  return {
    ...page,
    version: 1,
    target: decodeCompactRef(page.target),
    items: page.items.map(
      ([id, kind, file, line, column, relation, distance, inferred, evidence]) => ({
        ...decodeCompactFact([id, kind, file, line, column, relation, distance, inferred]),
        ...(evidence && { evidence }),
      }),
    ),
  };
}
