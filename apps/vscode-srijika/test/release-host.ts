import assert from 'node:assert/strict';
import { realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import * as vscode from 'vscode';

async function until(check: () => boolean, label: string) {
  const deadline = Date.now() + 30_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Timed out checking ' + label);
    await wait(100);
  }
}

function diagnostic(location: vscode.Uri, code = 'backend/line-limit') {
  return vscode.languages
    .getDiagnostics(location)
    .find((d) => d.source === 'Srijika Backend' && d.code === code);
}

const specimens = [
  [
    'typescript',
    'src/features/orders/parts/cost.ts',
    'export const first = 0;',
    'export const n$ = 1;',
  ],
  ['rust', 'src/lib.rs', 'pub fn start() {}', 'const _: i32 = 1;'],
  ['go', 'main.go', 'package main', 'const _ = 1'],
  ['python', 'app.py', 'from fastapi import FastAPI', 'value$ = 1'],
] as const;

async function checkLanguages(baseline: boolean) {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const projects = (baseline ? specimens.slice(0, 1) : specimens).map(
    ([target, file, first, line]) => {
      const folder = folders.find((f) => f.name === target);
      assert(folder, target);
      const uri = vscode.Uri.joinPath(folder.uri, file);
      const statements = Array.from({ length: 28 }, (_, i) => line.replace('$', String(i)));
      const source = [
        first,
        target === 'python' ? '# Totals' : '// Totals',
        '',
        ...statements,
      ].join('\r\n');
      return { target, uri, source, fixed: first + '\n' };
    },
  );
  assert.equal(folders.length, projects.length);
  await Promise.all(
    projects.map((p) => vscode.workspace.fs.writeFile(p.uri, Buffer.from(p.source))),
  );
  await until(() => projects.every((p) => diagnostic(p.uri)), 'all backend folders');
  for (const { target, uri, fixed, source } of projects) {
    const issue = diagnostic(uri);
    assert(issue, target);
    assert.equal(issue.range.start.line, 30);
    assert.equal(issue.range.start.character, 0);
    if (!baseline) assert.equal(issue.range.end.character, source.split('\n')[30]!.length);
    await vscode.workspace.fs.writeFile(uri, Buffer.from(fixed));
    await until(() => !diagnostic(uri), target + ' repair');
  }
  return projects.map((p) => p.target);
}

async function checkOptionalChecker() {
  const folder = vscode.workspace.workspaceFolders?.find((f) => f.name === 'python');
  assert(folder);
  const marker = vscode.Uri.joinPath(folder.uri, 'srijika.python.json');
  const config = vscode.workspace.getConfiguration('srijika');
  const read = () => diagnostic(marker, 'backend/python-checker');
  try {
    await config.update(
      'pythonChecker',
      join(__dirname, 'missing-checker'),
      vscode.ConfigurationTarget.Global,
    );
    await until(() => !!read(), 'missing optional checker');
    assert.equal(read()?.severity, vscode.DiagnosticSeverity.Warning);
  } finally {
    await config.update('pythonChecker', undefined, vscode.ConfigurationTarget.Global);
  }
  await until(() => !read(), 'cleared optional checker');
}

async function checkOwnership() {
  const go = vscode.workspace.workspaceFolders?.find((folder) => folder.name === 'go');
  assert(go);
  const uri = vscode.Uri.joinPath(go.uri, 'features/billing/entry.go');
  const prefix = 'import /* Ω */ _ ';
  const path = '"example.org/orders/features/orders"';
  const read = () => diagnostic(uri, 'backend/import');
  const fixed = 'package billing\r\n';
  await vscode.workspace.fs.writeFile(uri, Buffer.from(fixed + prefix + path + '\r\n'));
  await until(() => !!read(), 'private feature import');
  const problem = read();
  assert(problem);
  const expected = new vscode.Range(1, prefix.length, 1, prefix.length + path.length);
  assert(problem.range.isEqual(expected), 'Import range should select the quoted package path');
  await vscode.workspace.fs.writeFile(uri, Buffer.from(fixed));
  await until(() => !read(), 'corrected feature import');
}

// Only the small test harness is loaded in development mode. Srijika must come from the VSIX.
export async function run() {
  const id = 'srijika.srijika-language-support';
  const extension = vscode.extensions.getExtension(id);
  assert(extension);
  const version = process.env['SRIJIKA_TEST_VERSION'];
  assert.equal((extension.packageJSON as { version: string }).version, version);
  const installed = join(__dirname, 'extensions', id + '-' + version);
  assert.equal(await realpath(extension.extensionPath), await realpath(installed));
  await until(() => extension.isActive, 'automatic activation');
  const commands = await vscode.commands.getCommands(true);
  for (const command of ['srijika.openBackendImpact', 'srijika.editBackendOperation']) {
    assert(commands.includes(command), command);
  }
  const baseline = process.env['SRIJIKA_TEST_BASELINE'] === '1';
  const targets = await checkLanguages(baseline);
  const checks = ['activation', 'commands', 'backend/line-limit', 'repair'];
  if (!baseline) {
    await checkOwnership();
    await checkOptionalChecker();
    checks.push('backend/import', 'backend/python-checker');
  }
  await writeFile(
    join(__dirname, 'smoke.json'),
    JSON.stringify({
      id,
      version,
      vscode: vscode.version,
      targets,
      checks,
    }),
    { flag: 'wx' },
  );
}
