import { discloseDiagnostic, disclosurePolicy } from '@srijika/developer-engine';
import { isAbsolute, relative, resolve } from 'node:path';
import ts from 'typescript';

type DisclosurePolicy = Awaited<ReturnType<typeof disclosurePolicy>>;

interface TypeFinding {
  file: string;
  line: number;
  column: number;
  code: string;
  message: string;
}

/** TypeScript reads declarations and project references. No build, plugin or application is run. */
export function checkLibraryTypes(directory: string, policy?: DisclosurePolicy) {
  const root = ts.sys.realpath?.(resolve(directory)) ?? resolve(directory);
  const visited = new Set<string>();
  const checked = new Set<string>();
  const findings = new Map<string, TypeFinding>();
  const local = (file: string) => relative(root, file).replaceAll('\\', '/');
  const add = (finding: TypeFinding) => findings.set(JSON.stringify(finding), finding);

  function withinRoot(name: string) {
    return !isAbsolute(name) && name !== '..' && !name.startsWith('../');
  }

  function inRoot(file: string) {
    return withinRoot(local(ts.sys.realpath?.(file) ?? file));
  }

  let blocked = false;
  function inspect(path: string, depth = 0) {
    if (blocked) return;
    if (depth > 16 || visited.size >= 64 || !inRoot(path)) {
      blocked = true;
      add({
        file: 'tsconfig.json',
        line: 1,
        column: 1,
        code: 'PROJECT_LIMIT',
        message: 'Check up to 64 projects and 16 reference levels within the selected root.',
      });
      return;
    }
    const key = ts.sys.realpath?.(path) ?? path;
    if (visited.has(key)) return;
    visited.add(key);
    let withholdDetails = false;
    function readFile(file: string) {
      const text = ts.sys.readFile(file);
      if (policy && text !== undefined && !withholdDetails) {
        // Type diagnostics can include inferred values or types from a different file.
        const allowed = (name: string) =>
          withinRoot(name) ? policy.allowsPath(name) : policy.allowsText(name);
        withholdDetails = !allowed(local(file)) || !allowed(local(ts.sys.realpath?.(file) ?? file));
      }
      return text;
    }

    function diagnostic(item: ts.Diagnostic) {
      const position = item.file?.getLineAndCharacterOfPosition(item.start ?? 0);
      const hint =
        item.code === 7016 || item.code === 2307
          ? ' Check that the package and its type declarations are installed in this project.'
          : '';
      add({
        file: local(item.file?.fileName ?? path),
        line: (position?.line ?? 0) + 1,
        column: (position?.character ?? 0) + 1,
        code: 'TS' + item.code,
        message: withholdDetails
          ? 'Details withheld. Inspect the finding locally.'
          : ts.flattenDiagnosticMessageText(item.messageText, ' ') + hint,
      });
    }
    const configDiagnostics: ts.Diagnostic[] = [];
    const parsed = ts.getParsedCommandLineOfConfigFile(
      path,
      {
        noEmit: true,
        strict: true,
        noImplicitAny: true,
        strictNullChecks: true,
        strictFunctionTypes: true,
        noCheck: false,
        disableSourceOfProjectReferenceRedirect: false,
      },
      {
        ...ts.sys,
        readFile,
        onUnRecoverableConfigFileDiagnostic: (item) => configDiagnostics.push(item),
      },
    );
    for (const item of configDiagnostics) diagnostic(item);
    if (!parsed) return;
    parsed.errors.forEach(diagnostic);
    for (const ref of parsed.projectReferences ?? [])
      inspect(ts.resolveProjectReferencePath(ref), depth + 1);
    if (blocked) return;
    if (parsed.fileNames.some((file) => !inRoot(file))) {
      add({
        file: local(path),
        line: 1,
        column: 1,
        code: 'OUTSIDE_ROOT',
        message: 'Project inputs must stay inside the selected root.',
      });
      return;
    }
    if (!parsed.fileNames.length) return;
    // Consumers must see current sources even if the previous build left stale declarations.
    const host = Object.assign(ts.createCompilerHost(parsed.options), {
      readFile,
      useSourceOfProjectReferenceRedirect: () => true,
    });
    const program = ts.createProgram({
      host,
      rootNames: parsed.fileNames,
      options: parsed.options,
      ...(parsed.projectReferences ? { projectReferences: parsed.projectReferences } : {}),
    });
    for (const file of program.getSourceFiles()) {
      if (program.isSourceFileDefaultLibrary(file) || program.isSourceFileFromExternalLibrary(file))
        continue;
      if (!inRoot(file.fileName)) {
        add({
          file: local(path),
          line: 1,
          column: 1,
          code: 'OUTSIDE_ROOT',
          message: 'Project imports must stay inside the selected root.',
        });
        return;
      }
      if (!file.isDeclarationFile) checked.add(file.fileName);
    }
    ts.getPreEmitDiagnostics(program).forEach(diagnostic);
  }

  inspect(resolve(root, 'tsconfig.json'));
  if (!checked.size && !findings.size)
    add({
      file: 'tsconfig.json',
      line: 1,
      column: 1,
      code: 'NO_INPUTS',
      message: 'No application sources are included. Check include, files and references.',
    });
  const diagnostics = [...findings.values()].sort(
    (a, b) =>
      a.file.localeCompare(b.file) ||
      a.line - b.line ||
      a.column - b.column ||
      a.code.localeCompare(b.code),
  );
  return { ok: !findings.size, checkedFiles: checked.size, projects: visited.size, diagnostics };
}

export async function runLibraryTypes(directory: string, json: boolean): Promise<number> {
  const policy = await disclosurePolicy(directory);
  const report = checkLibraryTypes(directory, policy);
  report.diagnostics = report.diagnostics.map((row) => discloseDiagnostic(row, policy));
  if (json) console.log(JSON.stringify(report));
  else {
    for (const item of report.diagnostics)
      console.log(`${item.file}:${item.line}:${item.column} ${item.code} ${item.message}`);
    console.log(
      `Checked ${report.checkedFiles} source files. ${report.diagnostics.length} type errors.`,
    );
  }
  return report.ok ? 0 : 1;
}
