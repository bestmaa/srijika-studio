import type { BackendSource } from './analyzer.js';
import { type NativeDeclaration, nativeError } from './declaration-native.js';
import { goArchitectures, goOperatingSystems } from './go-build.js';

const keywords = new Set(
  (
    'break default func interface select case defer go map struct chan else goto package ' +
    'switch const fallthrough if range type continue for import return var'
  ).split(' '),
);
const name = /^[\p{L}_][\p{L}\p{Nd}_]*$/u;
const directive = /^(?:\/\/go:|\/\/\s*\+build\b|\/[/*]line[ \t])/u;

function scanner(input: BackendSource) {
  const { source } = input;
  const invalid = /[\0\uFEFF]|\r(?!\n)/gu;
  invalid.lastIndex = source.startsWith('\uFEFF') ? 1 : 0;
  const bad = invalid.exec(source);
  if (bad)
    throw nativeError(input, bad.index, bad.index + 1, 'Use UTF-8 with LF or CRLF line endings.');
  const tokens = /[ \t\r\n]+|\/\/[^\n]*|\/\*.*?\*\/|[\p{L}_][\p{L}\p{Nd}_]*|\x60[^\x60]*\x60|./gsuy;
  tokens.lastIndex = source.startsWith('\uFEFF') ? 1 : 0;
  const parts: string[] = [];
  let copied = 0;
  function next() {
    let newline = false;
    for (;;) {
      const match = tokens.exec(source);
      if (!match) return { value: '', start: source.length, end: source.length, newline: true };
      const [value] = match;
      const start = match.index;
      const end = tokens.lastIndex;
      if (directive.test(value))
        throw nativeError(input, start, end, 'Go directives cannot select or generate a resource.');
      if (!/^(?:[ \t\r\n]|\/\/|\/\*)/u.test(value)) return { value, start, end, newline };
      if (value.startsWith('/')) {
        parts.push(source.slice(copied, start), value.replace(/[^\r\n]/g, ' '));
        copied = end;
      }
      newline ||= value.includes('\n');
    }
  }
  return { next, masked: () => parts.join('') + source.slice(copied) };
}

export function readGoDeclaration(input: BackendSource): NativeDeclaration {
  // Go applies platform suffixes to the part of the filename before its first dot.
  const suffix = /_([a-z0-9]+)(?:_test)?\.resource\.go$/u.exec(input.path)?.[1] ?? '';
  if (goOperatingSystems.has(suffix) || goArchitectures.has(suffix))
    throw nativeError(input, 0, 0, 'Use a platform-independent Go resource filename.');
  const { next, masked } = scanner(input);
  let part = next();
  function fail(message: string): never {
    throw nativeError(input, part.start, part.end, message);
  }
  function take(value: string) {
    if (part.value !== value) fail('Expected ' + value + ' in a static Go resource.');
    part = next();
  }
  function identifier() {
    const id = part.value;
    if (!name.test(id) || keywords.has(id) || id === '_') fail('Expected a Go identifier.');
    part = next();
    return id;
  }

  take('package');
  const pkg = identifier();
  if (!part.newline) take(';');
  take('const');
  if (part.value === 'init' || (part.value === 'main' && pkg === 'main'))
    fail('Use a named Go constant outside the program entry points.');
  identifier();
  if (part.newline) fail('Keep the equals sign on the same line as the constant name.');
  take('=');
  if (!part.value.startsWith('\x60') || part.value.length < 2)
    fail('Expected a backtick-delimited JSON resource.');
  const span = { start: part.start + 1, end: part.end - 1 };
  part = next();
  if (!part.newline) take(';');
  if (part.value) fail('Declare exactly one constant per Go resource file.');
  return { ...span, masked: masked() };
}
