import type { BackendSource } from './analyzer.js';
import { nativeError, type NativeDeclaration } from './declaration-native.js';

// A single raw string avoids Rust escape decoding and preserves JSON source offsets.
export function readRustDeclaration(input: BackendSource): NativeDeclaration {
  const carriage = /\r(?!\n)/u.exec(input.source);
  if (carriage)
    throw nativeError(input, carriage.index, carriage.index + 1, 'Use LF or CRLF line endings.');
  const token = /r#"|[a-zA-Z0-9_]+|[^]/uy;
  const space = /[ \t\n\r]*/uy;
  let cursor = 0;
  function expect(value: string) {
    space.lastIndex = cursor;
    space.exec(input.source);
    const offset = space.lastIndex;
    token.lastIndex = offset;
    const found = token.exec(input.source)?.[0] ?? '';
    cursor = offset + found.length;
    if (found !== value) {
      throw nativeError(input, offset, cursor, 'Expected pub const RESOURCE: &str = r#"<JSON>"#;');
    }
  }
  for (const part of ['pub', 'const', 'RESOURCE', ':', '&', 'str', '=', 'r#"']) expect(part);
  const start = cursor;
  const end = input.source.indexOf('"#', start);
  if (end < 0)
    throw nativeError(input, start - 3, start, 'Missing closing "# for the resource literal.');
  cursor = end + 2;
  expect(';');
  expect('');
  return { start, end };
}
