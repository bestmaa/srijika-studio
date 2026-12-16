import type { BackendSource } from './analyzer.js';
import type { GoOptions } from './go-syntax.js';

// Go's filename rules retain historical ports and treat unix as a tag only.
const unix = new Set(
  'aix android darwin dragonfly freebsd hurd illumos ios linux netbsd openbsd solaris'.split(' '),
);
export const goOperatingSystems: ReadonlySet<string> = new Set([
  ...unix,
  'js',
  'nacl',
  'plan9',
  'wasip1',
  'windows',
  'zos',
]);
export const goArchitectures: ReadonlySet<string> = new Set(
  (
    '386 amd64 amd64p32 arm armbe arm64 arm64be loong64 mips mipsle mips64 mips64le mips64p32 ' +
    'mips64p32le ppc ppc64 ppc64le riscv riscv64 s390 s390x sparc sparc64 wasm'
  ).split(' '),
);

function tagsFor({ os, arch, tags }: GoOptions) {
  const selected = new Set([os, arch, ...tags]);
  if (unix.has(os)) selected.add('unix');
  if (os === 'android') selected.add('linux');
  if (os === 'illumos') selected.add('solaris');
  if (os === 'ios') selected.add('darwin');
  return selected;
}

function matchesFile(path: string, tags: ReadonlySet<string>, tests: boolean) {
  const name = path.split(/[\\/]/u).at(-1)!;
  if (!name.endsWith('.go') || /^[._]/u.test(name) || (!tests && name.endsWith('_test.go')))
    return false;
  const suffix = name.split('.', 1)[0]!.split('_').slice(1);
  if (suffix.at(-1) === 'test') suffix.pop();
  const last = suffix.pop() ?? '';
  if (goArchitectures.has(last)) {
    const os = suffix.pop() ?? '';
    return tags.has(last) && (!goOperatingSystems.has(os) || tags.has(os));
  }
  return !goOperatingSystems.has(last) || tags.has(last);
}

const tag = /^[\p{L}\p{Nd}_.]+$/u;
function invalid(): never {
  throw new Error('Invalid Go build expression.');
}

// Evaluate both sides, including inactive branches, so malformed constraints fail closed.
function modern(text: string, tags: ReadonlySet<string>) {
  const tokens = text.match(/[\p{L}\p{Nd}_.]+|&&|\|\||[^ \t]/gu) ?? [];
  let at = 0,
    terms = 0;
  function atom(depth: number): boolean {
    if (depth > 128 || ++terms > 1000) invalid();
    const negate = tokens[at] === '!';
    if (negate) at++;
    const token = tokens[at++] ?? '';
    if (token === '(') {
      const value = or(depth + 1);
      if (tokens[at++] !== ')') invalid();
      return negate !== value;
    }
    if (!tag.test(token)) invalid();
    return negate !== tags.has(token);
  }
  function and(depth: number) {
    let result = atom(depth);
    while (tokens[at] === '&&') {
      at++;
      result = atom(depth) && result;
    }
    return result;
  }
  function or(depth: number) {
    let result = and(depth);
    while (tokens[at] === '||') {
      at++;
      result = and(depth) || result;
    }
    return result;
  }
  const result = or(0);
  if (at !== tokens.length) invalid();
  return result;
}

function legacy(text: string, tags: ReadonlySet<string>) {
  let result = false,
    terms = 0;
  for (const word of text.split(/\s+/u)) {
    let match = true;
    for (const item of word.split(',')) {
      const negate = item.startsWith('!');
      const name = negate ? item.slice(1) : item;
      if (!tag.test(name) || ++terms > 101) invalid();
      if (tags.has(name) === negate) match = false;
    }
    result ||= match;
  }
  return result;
}

interface Directive {
  from: number;
  to: number;
  expression: string;
}
function header(source: string) {
  const current: Directive[] = [],
    old: Directive[] = [];
  // Legacy constraints must precede a blank line and any block comment or code.
  let allowOld = true,
    accepted = 0;
  const trivia = /[\s]+|\/\/[^\n]*|\/\*[\s\S]*?\*\//uy;
  for (;;) {
    const match = trivia.exec(source);
    if (!match) break;
    const [text] = match;
    if (text.startsWith('/*')) allowOld = false;
    if (allowOld && /\n[ \t\r]*\n/u.test(text)) accepted = old.length;
    if (!text.startsWith('//')) continue;
    const from = match.index,
      to = trivia.lastIndex;
    if (
      /^\/\/go:build(?:\s|$)/u.test(text) &&
      !source.slice(source.lastIndexOf('\n', from) + 1, from).trim()
    ) {
      current.push({ from, to, expression: text.slice(10).trim() });
    } else if (allowOld && /^\/\/\s*\+build(?:\s|$)/u.test(text)) {
      old.push({ from, to, expression: text.slice(text.indexOf('+build') + 6).trim() });
    }
  }
  return { current, old: old.slice(0, accepted) };
}

export function goBuild(
  input: BackendSource,
  options: GoOptions,
  error: (at: Directive, reason: string) => void,
): boolean {
  const tags = tagsFor(options);
  if (!matchesFile(input.path, tags, options.tests)) return false;
  const { current, old } = header(input.source);
  if (current.length > 1) {
    error(current[1]!, 'Only one //go:build constraint is allowed per Go file.');
    return true;
  }
  let selected = true;
  for (const at of current.length ? current : old) {
    try {
      if (!(current.length ? modern : legacy)(at.expression, tags)) selected = false;
    } catch {
      error(at, 'Invalid or overly complex Go build constraint.');
      return true;
    }
  }
  return selected;
}
