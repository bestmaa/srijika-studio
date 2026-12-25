import ts from 'typescript';
import { gunzipSync } from 'node:zlib';
import { dirname, resolve, sep } from 'node:path';
import type { Issue } from './graph.js';

declare const SRIJIKA_BROWSER_TYPES: string;
let declarations: Record<string, string> | undefined;
function embedded(file: string) {
  if (typeof SRIJIKA_BROWSER_TYPES === 'undefined') return undefined;
  declarations ??= JSON.parse(
    gunzipSync(Buffer.from(SRIJIKA_BROWSER_TYPES, 'base64')).toString('utf8'),
  ) as Record<string, string>;
  return declarations[file];
}

// Check only the bounded source snapshot and the compiler's own standard library.
// Do not follow a project's tsconfig, plugins, type roots or module search paths.
export function checkJavaScript(
  files: Map<string, string>,
  imports: ReadonlyMap<string, string[]>,
  library: (id: string, from: string) => string | undefined,
  issues: Issue[],
  rejectNoCheck = false,
) {
  const options: ts.CompilerOptions = {
    allowJs: true,
    checkJs: true,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
  };
  const host = ts.createCompilerHost(options);
  const canonical = (file: string) => host.getCanonicalFileName(resolve(file));
  const lib = canonical(dirname(ts.getDefaultLibFilePath(options))) + sep;
  const standard = (path: string) =>
    canonical(path).startsWith(lib) &&
    /^lib\.[\w.]+\.d\.ts$/.test(canonical(path).slice(lib.length));
  const content = new Map([...imports.keys()].map((file) => [canonical(file), file]));
  const originalRead = host.readFile.bind(host);
  host.readFile = (file) => {
    const path = content.get(canonical(file));
    if (path) return files.get(path);
    if (!standard(file)) return undefined;
    return embedded(canonical(file).slice(lib.length)) ?? originalRead(file);
  };
  host.fileExists = (file) => content.has(canonical(file)) || standard(file);
  host.getSourceFile = (file, language) => {
    const text = host.readFile(file);
    return text === undefined ? undefined : ts.createSourceFile(file, text, language, true);
  };
  host.resolveModuleNames = (names, containingFile) =>
    names.map((name) => {
      const file = content.get(canonical(containingFile));
      const target = file && library(name, file);
      return target && imports.has(target) ? { resolvedFileName: resolve(target) } : undefined;
    });
  const program = ts.createProgram([...content.keys()], options, host);
  if (rejectNoCheck) {
    for (const source of program.getSourceFiles()) {
      const file = content.get(canonical(source.fileName));
      const directive = (source as ts.SourceFile & { checkJsDirective?: ts.CheckJsDirective })
        .checkJsDirective;
      if (file && directive?.enabled === false) {
        issues.push({
          file,
          line: source.getLineAndCharacterOfPosition(directive.pos).line + 1,
          message: 'Remove @ts-nocheck to verify this module.',
        });
      }
    }
  }
  for (const diagnostic of program.getSemanticDiagnostics()) {
    if (!diagnostic.file) continue;
    const file = content.get(canonical(diagnostic.file.fileName));
    if (!file) continue;
    issues.push({
      file,
      line: diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1,
      message:
        'TS' +
        diagnostic.code +
        ' ' +
        ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
    });
  }
}
