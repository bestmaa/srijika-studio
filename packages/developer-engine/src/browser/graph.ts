import { posix } from 'node:path';
import ts from 'typescript';

export interface BrowserEdge {
  from: string;
  to: string;
  line: number;
  kind:
    | 'import'
    | 'entry'
    | 'asset'
    | 'event'
    | 'level'
    | 'behavior'
    | 'next'
    | 'test'
    | 'request'
    | 'requires';
}

export interface Issue {
  file: string;
  line: number;
  message: string;
}

export function owner(file: string) {
  if (file === 'public/src/main.js') return 'bootstrap';
  return (
    file.match(/^public\/src\/(.+)\/[^/]+$/)?.[1] ??
    (posix.dirname(file) === '.' ? 'project' : posix.dirname(file))
  );
}

export function assetGraph(
  files: Map<string, string>,
  vendor: Map<string, string>,
  issues: Issue[],
  edges: BrowserEdge[],
) {
  function link(file: string, raw: string, line: number, kind: 'asset' | 'entry', base = file) {
    if (/^(?:https?:|data:|blob:|#|\/\/)/i.test(raw)) return;
    const path = raw.split(/[?#]/)[0] ?? '';
    if (!path) return;
    let target: string;
    try {
      const local = decodeURIComponent(path);
      target = local.startsWith('/')
        ? posix.join('public', local)
        : posix.join(posix.dirname(base), local);
    } catch {
      issues.push({ file, line, message: 'Malformed asset URL ' + raw });
      return;
    }
    if (
      !target.startsWith('public/') ||
      target.includes('\\') ||
      (!files.has(target) && !vendor.has(target))
    ) {
      issues.push({ file, line, message: 'Missing or out-of-project asset ' + raw });
      return;
    }
    if (kind === 'entry' && target !== 'public/src/main.js' && !vendor.has(target)) {
      issues.push({
        file,
        line,
        message: 'Start scripts from public/src/main.js and import owned modules there.',
      });
      return;
    }
    edges.push({ from: file, to: target, line, kind });
  }
  function document(file: string, source: string) {
    const html = /\.html?$/i.test(file);
    if (!html && !file.endsWith('.css')) return;
    const expression = html
      ? /<(script|img|link|source|video|audio|iframe)\b[^>]*?>/gi
      : /url\(\s*["']?([^)'"\s]+)["']?\s*\)/gi;
    const text = html
      ? source.replace(/<!--[\s\S]*?-->/g, (s) => s.replace(/[^\n]/g, ' '))
      : source.replace(/\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, ' '));
    for (const match of text.matchAll(expression)) {
      const line = text.slice(0, match.index).split('\n').length;
      if (!html) {
        link(file, match[1] ?? '', line, 'asset');
        continue;
      }
      const tag = match[1]?.toLowerCase();
      if (
        tag === 'link' &&
        !/\brel\s*=\s*["']?(?:stylesheet|icon|preload|modulepreload)\b/i.test(match[0])
      )
        continue;
      for (const attr of match[0].matchAll(
        /\s(?:src|href|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
      )) {
        if (
          tag === 'script' &&
          (attr[1] ?? attr[2] ?? attr[3] ?? '').endsWith('src/main.js') &&
          !/\stype\s*=\s*["']?module\b/i.test(match[0])
        )
          issues.push({ file, line, message: 'Load src/main.js as a module.' });
        link(file, attr[1] ?? attr[2] ?? attr[3] ?? '', line, tag === 'script' ? 'entry' : 'asset');
      }
    }
    if (
      file === 'public/index.html' &&
      !edges.some((e) => e.from === file && e.kind === 'entry' && e.to === 'public/src/main.js')
    )
      issues.push({
        file,
        line: 1,
        message: 'Add <script type="module" src="./src/main.js"></script> to the page.',
      });
  }
  function call(source: ts.SourceFile, node: ts.Node) {
    if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return;
    const arg = node.arguments?.[0];
    if (!arg || !ts.isStringLiteralLike(arg)) return;
    const from = source.fileName;
    const line = source.getLineAndCharacterOfPosition(arg.getStart(source)).line + 1;
    const name = ts.isPropertyAccessExpression(node.expression)
      ? node.expression.name.text
      : ts.isIdentifier(node.expression)
        ? node.expression.text
        : undefined;
    if (name === 'addEventListener' || name === 'removeEventListener') {
      edges.push({ from, to: 'event:' + arg.text, kind: 'event', line });
    } else if (name === 'URL' && node.arguments?.[1]?.getText(source) === 'import.meta.url') {
      link(from, arg.text, line, 'asset');
    } else if (name === 'fetch') {
      if (/^(?:\.\/|\.\.\/)/.test(arg.text) && /\.[a-z0-9]+(?:[?#]|$)/i.test(arg.text))
        link(from, arg.text, line, 'asset', 'public/index.html');
      else edges.push({ from, to: 'request:' + arg.text, line, kind: 'request' });
    }
  }
  return { document, call };
}
