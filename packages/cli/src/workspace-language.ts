import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import { devNull } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { promisify } from 'node:util';
import ts from 'typescript';
import {
  meaningfulSourceLines,
  resolveSrijikaArchitectureConfig,
} from '@srijika/architecture-rules';
import {
  inspectPythonTypes,
  inspectSrijikaProject,
  SrijikaProjectFileSystem,
  SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
  type BackendDiagnostic,
  type WorkspaceTarget,
  type TypeScriptVerification,
} from '@srijika/developer-engine';

export class MissingPrerequisite extends Error {}

export function messages(diagnostics: readonly BackendDiagnostic[]) {
  return diagnostics.map(
    (d) => d.file + ':' + d.line + ':' + d.column + ' ' + d.code + ' ' + d.message,
  );
}

const required = ['strict', 'noUncheckedIndexedAccess', 'exactOptionalPropertyTypes'] as const;
const strictOptions = [
  'strictNullChecks',
  'strictFunctionTypes',
  'strictBindCallApply',
  'strictPropertyInitialization',
  'noImplicitAny',
  'noImplicitThis',
  'useUnknownInCatchVariables',
  'alwaysStrict',
  'strictBuiltinIteratorReturn',
] as const;

async function typescript(
  root: string,
  service: boolean,
  verification?: TypeScriptVerification,
  uiMaxLines?: number,
) {
  const fs = await SrijikaProjectFileSystem.open(root);
  if (!(await fs.isRegularFile('tsconfig.json')))
    throw new MissingPrerequisite('Missing tsconfig.json. Add a strict TypeScript configuration.');
  const raw = await fs.readText('tsconfig.json', 256 * 1024);
  const file = join(root, 'tsconfig.json');
  const parsed = ts.parseJsonText(file, raw.source);
  const config = ts.parseJsonSourceFileConfigFileContent(parsed, ts.sys, root, {}, file);
  const format = (diagnostics: readonly ts.Diagnostic[]) =>
    diagnostics.map((d) =>
      ts
        .formatDiagnostic(d, {
          getCanonicalFileName: (name) => name,
          getCurrentDirectory: () => root,
          getNewLine: () => '\n',
        })
        .trim(),
    );
  if (config.errors.length) return format(config.errors);
  const options = config.options;
  const errors: string[] = [];
  for (const key of required)
    if (options[key] !== true) errors.push('Enable ' + key + ' in tsconfig.json.');
  for (const key of strictOptions)
    if (options[key] === false) errors.push('Remove the ' + key + ' override in tsconfig.json.');
  if (options.noCheck) errors.push('Disable noCheck in tsconfig.json.');
  if (service && options.allowJs) errors.push('Disable allowJs in strict service apps.');
  const compilerOptions = { ...options, noEmit: true, noCheck: false };
  const program = ts.createProgram({
    rootNames: config.fileNames,
    options: compilerOptions,
    ...(verification && { host: verification.host(compilerOptions) }),
    ...(config.projectReferences && { projectReferences: config.projectReferences }),
  });
  if (service) {
    // Resolved files also cover path aliases, re-exports and type-only references.
    for (const source of program.getSourceFiles()) {
      const path = ts.sys.realpath?.(source.fileName) ?? source.fileName;
      const fromApp = relative(fs.root, path).replaceAll('\\', '/');
      if (/^\.\.\/[a-z][a-z0-9-]*\//u.test(fromApp))
        errors.push(fromApp.slice(3) + ' belongs to another app. Use a workspace package.');
    }
  }
  const suffix =
    uiMaxLines && !service && (await fs.isRegularFile('srijika.config.json'))
      ? resolveSrijikaArchitectureConfig((await inspectSrijikaProject(root)).architecture).uiSuffix
      : undefined;
  const sources = await fs.walkFiles(['.'], {
    maximumFiles: 4096,
    ignoredDirectoryNames: SRIJIKA_IGNORED_PROJECT_DIRECTORIES,
    allowIgnoredDirectorySymlinks: true,
    acceptFile: (name) => (service ? /\.[cm]?[jt]sx?$/u : /\.[cm]?tsx?$/u).test(name),
  });
  for (const { relativePath, absolutePath } of sources) {
    // Use the parser's effective directive so comments in strings and superseded directives are ignored.
    const source: (ts.SourceFile & { checkJsDirective?: ts.CheckJsDirective }) | undefined =
      program.getSourceFile(absolutePath);
    if (/\.[cm]?jsx?$/u.test(relativePath)) errors.push('Untyped source: ' + relativePath);
    else if (!source) errors.push('Outside tsconfig.json: ' + relativePath);
    else if (source.checkJsDirective?.enabled === false)
      errors.push('Remove @ts-nocheck: ' + relativePath);
    if (source && suffix && uiMaxLines && relativePath.endsWith(suffix)) {
      const lines = meaningfulSourceLines(source, source);
      if (lines.length > uiMaxLines)
        errors.push(
          relativePath +
            ':' +
            (lines[uiMaxLines]! + 1) +
            ' exceeds the UI limit of ' +
            uiMaxLines +
            ' meaningful lines.',
        );
    }
  }
  const diagnostics =
    verification && !errors.length
      ? await verification.diagnostics(program)
      : ts.getPreEmitDiagnostics(program);
  return [...errors, ...format(diagnostics)];
}

const execute = promisify(execFile);
async function native(root: string, target: 'go' | 'rust') {
  const [command, args] =
    target === 'go'
      ? (['go', ['build', '-mod=readonly', '-o', devNull, './...']] as const)
      : (['cargo', ['check', '--all-targets', '--locked']] as const);
  try {
    await execute(command, args, {
      cwd: root,
      windowsHide: true,
      timeout: 300000,
      maxBuffer: 4 * 1024 * 1024,
    });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      throw new MissingPrerequisite('Install ' + command + ' and add it to PATH.');
    throw error;
  }
  return [];
}

export async function languageDiagnostics(
  root: string,
  target: WorkspaceTarget,
  checker?: string,
  service = true,
  verification?: TypeScriptVerification,
  uiMaxLines?: number,
) {
  if (target === 'typescript') return typescript(root, service, verification, uiMaxLines);
  if (target === 'go' || target === 'rust') return native(root, target);
  if (!checker || !isAbsolute(checker))
    throw new MissingPrerequisite(
      'Supply --checker with an absolute path to a trusted Python type checker.',
    );
  try {
    await access(checker);
  } catch {
    throw new MissingPrerequisite('Cannot access the Python type checker. Check --checker.');
  }
  return messages((await inspectPythonTypes(root, checker)).diagnostics);
}
