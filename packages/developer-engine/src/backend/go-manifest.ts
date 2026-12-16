import { posix } from 'node:path';
import type { SourceLocation } from './model.js';

export interface GoModule {
  path: string;
  location: SourceLocation;
}

export interface GoReplacement extends GoModule {
  version: string;
  directory: string | null;
}

export const goIgnored = new Set(['.git', '.srijika', 'testdata', 'vendor', 'node_modules']);

export function skipGoName(name: string) {
  return name.startsWith('.') || name.startsWith('_') || goIgnored.has(name);
}

export function goDirectory(base: string, path: string): string {
  if (!path || path.length > 1024 || path.startsWith('/') || /[\\:\0\r\n]/u.test(path))
    throw new Error('Use a relative Go directory inside the workspace.');
  const directory = posix.join(base, path).replace(/\/$/u, '');
  if (directory === '.') return '';
  const parts = directory.split('/');
  if (parts.length > 32 || parts.some(skipGoName))
    throw new Error('Go directories must stay inside the workspace and outside ignored trees.');
  return directory;
}

// Read one directive line. Slashes in quoted names are literal, not comment markers.
function tokens(line: string, invalid: () => never) {
  const words: string[] = [];
  let first = 0;
  const pattern = /\s+|\/\/.*|[()]|"(?:[^"\\]|\\.)*"|(?:[^"()\s/]|\/(?!\/))+/uy;
  while (pattern.lastIndex < line.length) {
    const word = pattern.exec(line)?.[0] ?? invalid();
    if (word.startsWith('//')) break;
    if (!word.trim()) continue;
    if (!first) first = word.length;
    if (!word.startsWith('"')) words.push(word);
    else {
      try {
        words.push(JSON.parse(word) as string);
      } catch {
        invalid();
      }
    }
  }
  return { words, first };
}

function modulePath(value: string | undefined, invalid: () => never) {
  if (
    !value ||
    value.length > 1024 ||
    value
      .split('/')
      .some(
        (part) => !/^[A-Za-z0-9_~.-]+$/u.test(part) || part.startsWith('.') || part.endsWith('.'),
      )
  )
    return invalid();
  return value;
}

function replacement(
  words: string[],
  location: SourceLocation,
  invalid: () => never,
): GoReplacement {
  const arrow = words.indexOf('=>');
  if (arrow !== 1 && arrow !== 2) invalid();
  const path = modulePath(words[0], invalid);
  const version = arrow === 2 ? words[1]! : '';
  if (arrow === 2 && !version) invalid();
  const target = words[arrow + 1];
  if (target && words.length === arrow + 2 && /^\.\.?(?:\/|$)/u.test(target))
    return { path, version, directory: target, location };
  if (words.length !== arrow + 3 || !words[arrow + 2]) invalid();
  modulePath(target, invalid);
  return { path, version, directory: null, location };
}

const common = ['go', 'toolchain', 'godebug', 'replace'];
const workDirectives = new Set([...common, 'use']);
const moduleDirectives = new Set([...common, 'module', 'require', 'exclude', 'retract', 'tool']);

export function goManifest(source: string, file: string) {
  const workspace = file === 'go.work';
  const allowed = workspace ? workDirectives : moduleDirectives;
  const uses = new Set<string>();
  const replacements: GoReplacement[] = [];
  let module: GoModule | undefined;
  let block = '';
  let line = 0;
  let offset = 0;
  function invalid(): never {
    throw new Error('Invalid or unsupported Go directive in ' + file + ':' + line + '.');
  }
  for (const text of source.split('\n')) {
    line++;
    const start = offset + text.search(/\S/u);
    const column = start - offset + 1;
    offset += text.length + 1;
    const { words, first } = tokens(text, invalid);
    if (!words.length) continue;
    if (block && words.length === 1 && words[0] === ')') {
      block = '';
      continue;
    }
    const key = block || words.shift()!;
    if (!allowed.has(key)) invalid();
    if (!block && words.length === 1 && words[0] === '(') {
      block = key;
      continue;
    }
    if (words.includes('(') || words.includes(')') || !words.length) invalid();
    const location = { file, line, column, start, end: start + first };
    if (key === 'module') {
      if (module || words.length !== 1) invalid();
      module = { path: modulePath(words[0], invalid), location };
    } else if (key === 'use') {
      if (words.length !== 1) invalid();
      const root = goDirectory('', words[0]!);
      if (uses.has(root)) invalid();
      uses.add(root);
      if (uses.size > 128) throw new Error('Go workspace exceeds the 128-module limit.');
    } else if (key === 'replace') {
      replacements.push(replacement(words, location, invalid));
      if (replacements.length > 2048) throw new Error('Too many Go replacements.');
    }
  }
  if (block) invalid();
  if (workspace && !uses.size) throw new Error('Expected at least one use directive in go.work.');
  if (!workspace && !module) throw new Error('Missing Go module declaration in ' + file + '.');
  return { module, uses, replacements };
}
