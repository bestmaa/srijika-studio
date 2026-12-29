import { posix } from 'node:path';
import ts from 'typescript';
import { checkSrijikaArchitecture } from '../architecture.js';
import { inspectBackendArchitecture } from '../backend/architecture-only.js';
import { inspectBackend } from '../backend/compiler.js';
import { backendScope } from '../backend/selection.js';
import { inspectBrowserProject } from '../browser/check.js';
import { checkProductRules } from '../product-rules/index.js';
import { SrijikaProjectFileSystem as FS } from '../project-filesystem.js';
import { checkSrijikaUiDiagnostics } from '../ui-diagnostics.js';
import { inventory, select, type Unit } from './selection.js';
import type { ProductWorkCheck, ProductWorkDiagnostic, ProductWorkProof } from './types.js';

function failure(name: string, message: string): ProductWorkCheck {
  return { name, ok: false, checkedFiles: 0, diagnostics: [{ file: '.', line: 1, message }] };
}

async function syntax(unit: Unit) {
  const diagnostics: ProductWorkDiagnostic[] = [];
  let checkedFiles = 0,
    remaining = 24 * 1024 * 1024;
  for (const file of unit.sources) {
    if (!/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(file) || /\.d\.[cm]?ts$/i.test(file)) continue;
    const source = await unit.fs.readText(file, Math.min(remaining, 1024 * 1024));
    remaining -= source.size;
    const result = ts.transpileModule(source.source, {
      fileName: file,
      reportDiagnostics: true,
      compilerOptions: {
        allowJs: true,
        jsx: ts.JsxEmit.Preserve,
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.ESNext,
      },
    });
    checkedFiles++;
    for (const item of result.diagnostics ?? []) {
      const line = (item.file?.getLineAndCharacterOfPosition(item.start ?? 0).line ?? 0) + 1;
      diagnostics.push({
        file,
        line,
        message: ts.flattenDiagnosticMessageText(item.messageText, ' '),
      });
    }
  }
  return { checkedFiles, diagnostics };
}

async function verifyUnit(unit: Unit, checks: ProductWorkCheck[]) {
  const { fs, kind, prefix, policy } = unit;
  const root = fs.root;
  const visible = !prefix || policy.allowsText(prefix);
  function add(layer: string, count: number, issues: readonly ProductWorkDiagnostic[]) {
    const name = prefix ? (visible ? prefix : 'project') + ' / ' + layer : layer;
    const diagnostics = issues.slice(0, 64).map(({ file, line, message }) => {
      const allowed = visible && policy.allowsPath(file) && policy.allowsText(message);
      return allowed
        ? { file: posix.join(prefix, file), line, message: message.slice(0, 500) }
        : {
            file: '.',
            line: 1,
            message: 'A diagnostic was withheld by the project disclosure policy.',
          };
    });
    checks.push({ name, ok: !issues.length, checkedFiles: count, diagnostics });
  }
  if (kind === 'browser') {
    const result = await inspectBrowserProject(root);
    add('browser', result.checkedFiles, result.diagnostics);
  } else {
    const result = await syntax(unit);
    add('syntax', result.checkedFiles, result.diagnostics);
  }
  if (kind === 'api') {
    const { target, mode } = unit.api ?? (await backendScope(root));
    const report = await inspectBackendArchitecture(root, target);
    add('architecture', report.files.length, report.diagnostics);
    if (mode !== 'architecture-only') {
      const backend = await inspectBackend(root, target);
      add('contracts', report.files.length, backend.diagnostics);
    }
  }
  if (kind === 'react') {
    const architecture = await checkSrijikaArchitecture(root);
    const problems = architecture.diagnostics
      .filter((row) => row.severity === 'error')
      .map((row) => ({ file: row.fileName, line: row.span.line, message: row.message }));
    if (architecture.adoption && !architecture.adoption.summary.fullProjectSuccess)
      problems.push({
        file: 'srijika.config.json',
        line: 1,
        message: 'React adoption covers only part of the project.',
      });
    add('architecture', architecture.checkedFiles, problems);
    const ui = await checkSrijikaUiDiagnostics(root);
    add(
      'visual',
      ui.checkedFiles,
      ui.diagnostics.map((row) => ({
        file: row.span.fileName ?? row.fileName,
        line: row.span.line,
        message: row.message,
      })),
    );
  }
  if (await fs.isRegularFile('srijika.rules.json')) {
    const report = await checkProductRules(root);
    const errors = [...report.diagnostics] as ProductWorkDiagnostic[];
    if (report.truncated || (!report.ok && !errors.length))
      errors.push({ file: 'srijika.rules.json', line: 1, message: 'Incomplete product checks.' });
    add('product rules', report.checkedFiles, errors);
  }
}

export async function verifyProductWork(
  root: string,
  changed?: string[],
): Promise<ProductWorkProof> {
  const checks: ProductWorkCheck[] = [];
  try {
    const fs = await FS.open(root);
    const all = await inventory(fs);
    const plan = await select(fs, changed, all);
    for (const unit of plan.units) {
      try {
        await verifyUnit(unit, checks);
      } catch {
        checks.push(
          failure(
            unit.kind,
            'A project check could not complete. Inspect the project markers and source files.',
          ),
        );
      }
    }
    const ok = checks.length > 0 && checks.every((row) => row.ok);
    return {
      ok,
      scope: plan.scope,
      reason: plan.reason,
      tests: plan.tests,
      checks,
      testsExecuted: false,
    };
  } catch {
    const reason =
      'Could not establish a safe project inventory. Review project markers, links and source limits.';
    return {
      ok: false,
      scope: 'full',
      reason,
      checks: [failure('inventory', reason)],
      tests: [],
      testsExecuted: false,
    };
  }
}
