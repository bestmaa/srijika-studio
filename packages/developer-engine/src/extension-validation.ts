type Row = Record<string, unknown>;
const invalid = () => new Error('Malformed extension data.');
export const slug = (value: unknown) =>
  typeof value === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(value);
export const revision = (value: unknown) =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const identifier = (value: unknown) =>
  typeof value === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/.test(value);
export const version = (value: unknown) =>
  typeof value === 'string' &&
  value.length <= 96 &&
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/.test(
    value,
  );
export function object(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  return value as Row;
}
export function checkKeys(row: Row, keys: string[]) {
  if (Object.keys(row).some((key) => !keys.includes(key))) throw invalid();
}

/** Cap structure before serialization. Reject getters, sparse arrays and non-JSON values. */
export function checkedJson(value: unknown, limit: number): unknown {
  let remaining = limit,
    count = 0;
  function visit(item: unknown, depth: number) {
    if (depth > 24 || ++count > 32768 || remaining < 0) throw invalid();
    if (typeof item === 'string') {
      remaining -= item.length;
      return;
    }
    if (
      item === null ||
      typeof item === 'boolean' ||
      (typeof item === 'number' && Number.isFinite(item))
    )
      return;
    if (!item || typeof item !== 'object') throw invalid();
    const array = Array.isArray(item);
    const proto: unknown = Object.getPrototypeOf(item);
    if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null)
      throw invalid();
    const keys = Object.keys(item);
    if (
      keys.length > 32768 ||
      (array && keys.length !== item.length) ||
      Reflect.ownKeys(item).length !== keys.length + (array ? 1 : 0)
    )
      throw invalid();
    keys.forEach((key, index) => {
      if (
        (array && key !== String(index)) ||
        ['__proto__', 'constructor', 'prototype'].includes(key)
      )
        throw invalid();
      const descriptor = Object.getOwnPropertyDescriptor(item, key);
      if (!descriptor || !('value' in descriptor)) throw invalid();
      if (!array) remaining -= key.length;
      visit(descriptor.value, depth + 1);
    });
  }
  visit(value, 0);
  if (remaining < 0) throw invalid();
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text) + 1 > limit) throw new Error('Extension frame exceeds byte limit.');
  return JSON.parse(text) as unknown;
}
export function decodeLine(text: string, limit: number): unknown {
  if (typeof text !== 'string' || Buffer.byteLength(text) > limit) throw invalid();
  const line = text.replace(/\r?\n$/, '');
  if (/[\r\n]/.test(line)) throw invalid();
  try {
    return JSON.parse(line) as unknown;
  } catch {
    throw invalid();
  }
}

function text(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' &&
    value.length <= max &&
    !!value.trim() &&
    !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value)
  );
}
function position(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 16777216
  );
}
function location(value: unknown) {
  const row = object(value);
  checkKeys(row, ['file', 'line', 'column', 'endLine', 'endColumn']);
  const file = row['file'],
    line = row['line'],
    column = row['column'],
    endLine = row['endLine'],
    endColumn = row['endColumn'];
  if (
    !text(file, 1024) ||
    /[\\:<>|?*]/.test(file) ||
    file.split('/').some((p) => !p || p === '.' || p === '..' || /[. ]$/.test(p)) ||
    !position(line) ||
    !position(column) ||
    ((endLine !== undefined || endColumn !== undefined) &&
      (!position(endLine) ||
        !position(endColumn) ||
        endLine < line ||
        (endLine === line && endColumn < column)))
  )
    throw invalid();
}
export function checkDiagnostic(value: unknown) {
  const row = object(value);
  checkKeys(row, ['code', 'message', 'severity', 'location']);
  if (
    !identifier(row['code']) ||
    !text(row['message'], 2048) ||
    !['error', 'warning', 'info'].some((v) => row['severity'] === v)
  )
    throw invalid();
  if (row['location'] !== undefined) location(row['location']);
}
export function checkGraph(value: unknown) {
  const row = object(value);
  checkKeys(row, ['nodes', 'edges']);
  const nodes = row['nodes'],
    edges = row['edges'];
  if (!Array.isArray(nodes) || nodes.length > 1024 || !Array.isArray(edges) || edges.length > 2048)
    throw invalid();
  const ids = new Set<string>();
  for (const value of nodes) {
    const node = object(value);
    checkKeys(node, ['id', 'kind', 'label', 'location']);
    const id = node['id'];
    if (!text(id, 256) || ids.has(id) || !identifier(node['kind']) || !text(node['label'], 256))
      throw invalid();
    ids.add(id);
    location(node['location']);
  }
  for (const value of edges) {
    const edge = object(value);
    checkKeys(edge, ['from', 'to', 'reason', 'location']);
    if (!text(edge['from'], 256) || !text(edge['to'], 256) || !text(edge['reason'], 256))
      throw invalid();
    location(edge['location']);
  }
}
