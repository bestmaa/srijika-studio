import type { BackendSource } from './analyzer.js';
import { nativeError, type NativeDeclaration } from './declaration-native.js';

// Read a single top-level assignment. Never import the module or evaluate Python expressions.
export function readPythonDeclaration(input: BackendSource): NativeDeclaration {
  const { source } = input;
  const carriage = /\r(?!\n)/u.exec(source);
  if (carriage)
    throw nativeError(input, carriage.index, carriage.index + 1, 'Use LF or CRLF line endings.');
  const token = /r'''|[\p{L}\p{N}_]+|./suy;
  let cursor = /^(?:[ \t]*\r?\n)*/u.exec(source)![0].length;
  function expect(expected: string) {
    token.lastIndex = cursor;
    const found = token.exec(source)?.[0] ?? '';
    if (found !== expected)
      throw nativeError(
        input,
        cursor,
        cursor + found.length,
        "Expected one top-level RESOURCE = r'''<JSON>''' assignment.",
      );
    cursor += found.length;
  }
  function spaces() {
    const space = /[ \t]*/uy;
    space.lastIndex = cursor;
    space.exec(source);
    cursor = space.lastIndex;
  }
  expect('RESOURCE');
  spaces();
  expect('=');
  spaces();
  expect("r'''");
  const start = cursor;
  const end = source.indexOf("'''", start);
  if (end < 0)
    throw nativeError(input, start - 4, start, "Missing closing ''' for the resource literal.");
  cursor = end + 3;
  const trailing = /[ \t\r\n]*/uy;
  trailing.lastIndex = cursor;
  trailing.exec(source);
  cursor = trailing.lastIndex;
  expect('');
  return { start, end };
}
